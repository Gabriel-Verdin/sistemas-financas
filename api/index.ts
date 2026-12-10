import crypto from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { categorias, formasPagamento, gastos, parcelasPagas, receitas, usuarios } from "../db/schema.js";

const CATS_PAD = [
  { nome: "Moradia", emoji: "🏠" },
  { nome: "Alimentação", emoji: "🍽️" },
  { nome: "Transporte", emoji: "🚗" },
  { nome: "Lazer", emoji: "🎉" },
  { nome: "Saúde", emoji: "💊" },
  { nome: "Outros", emoji: "📦" },
];
const FORMAS_PAD = ["Pix", "Dinheiro", "Cartão de débito", "Cartão de crédito"];

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const ruim = (msg: string) => new HttpError(400, msg);

// ---------- autenticação simples via cookie assinado ----------
const COOKIE_NAME = "cf_session";
const SECRET = process.env.AUTH_SECRET || process.env.DATABASE_URL || "segredo-local-trocar";

function assinarToken(email: string): string {
  const payload = Buffer.from(JSON.stringify({ email, exp: Date.now() + 1000 * 60 * 60 * 24 * 30 })).toString("base64url");
  const sig = crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verificarToken(req: Request): string | null {
  const cookieHeader = req.headers.get("cookie") || "";
  const match = cookieHeader.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (!match) return null;
  const token = match.slice(COOKIE_NAME.length + 1);
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const esperado = crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
  if (sig !== esperado) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data.email || data.exp < Date.now()) return null;
    return data.email;
  } catch {
    return null;
  }
}

function cookieHeader(valor: string, maxAge: number): string {
  return `${COOKIE_NAME}=${valor}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${maxAge}`;
}

// ---------- validação ----------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

function texto(v: unknown, campo: string, max = 200, obrigatorio = true): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (obrigatorio && !s) throw ruim(`Campo "${campo}" é obrigatório`);
  if (s.length > max) throw ruim(`Campo "${campo}" é longo demais`);
  return s;
}
function inteiro(v: unknown, campo: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw ruim(`Campo "${campo}" inválido`);
  return v;
}
function mes(v: unknown, campo: string, opcional = false): string | null {
  if (opcional && (v === "" || v == null)) return null;
  if (typeof v !== "string" || !MES.test(v)) throw ruim(`Campo "${campo}" inválido`);
  return v;
}
function uuid(v: unknown): string {
  if (typeof v !== "string" || !UUID.test(v)) throw ruim("Identificador inválido");
  return v.toLowerCase();
}
function refParcela(v: unknown): string {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v : "";
  if (!/^\d{1,3}$/.test(s) && !MES.test(s)) throw ruim("Parcela inválida");
  return s;
}

function lerGasto(b: any) {
  const fixo = b?.fixo === true;
  const inicio = mes(b?.inicio, "inicio")!;
  const fim = fixo ? mes(b?.fim, "fim", true) : null;
  if (fim && fim < inicio) throw ruim("O mês final é anterior ao inicial");
  return {
    descricao: texto(b?.desc, "desc"),
    total: inteiro(b?.total, "total", 1, 2_000_000_000),
    parcelas: fixo ? 1 : inteiro(b?.n, "n", 1, 120),
    fixo,
    inicio,
    fim,
    categoria: texto(b?.cat, "cat", 100, false) || "Outros",
    forma: texto(b?.forma, "forma", 100, false),
  };
}
function lerReceita(b: any) {
  return {
    descricao: texto(b?.desc, "desc"),
    valor: inteiro(b?.valor, "valor", 1, 2_000_000_000),
    inicio: mes(b?.inicio, "inicio")!,
    fixa: b?.fixa === true,
  };
}
function lerCategoria(b: any) {
  return { nome: texto(b?.nome, "nome", 100), emoji: texto(b?.emoji, "emoji", 16, false) || "📦" };
}

const refValida = (ref: string, fixo: boolean, n: number) =>
  fixo ? MES.test(ref) : /^\d+$/.test(ref) && Number(ref) >= 1 && Number(ref) <= n;

// ---------- leitura ----------
async function carregar(userId: string) {
  const novo = await db.insert(usuarios).values({ userId }).onConflictDoNothing().returning();
  if (novo.length) {
    await db.insert(categorias).values(CATS_PAD.map((c) => ({ userId, ...c }))).onConflictDoNothing();
    await db.insert(formasPagamento).values(FORMAS_PAD.map((nome) => ({ userId, nome }))).onConflictDoNothing();
  }

  const [gs, rs, cs, fs] = await Promise.all([
    db.select().from(gastos).where(eq(gastos.userId, userId)).orderBy(asc(gastos.createdAt)),
    db.select().from(receitas).where(eq(receitas.userId, userId)).orderBy(asc(receitas.createdAt)),
    db.select().from(categorias).where(eq(categorias.userId, userId)).orderBy(asc(categorias.id)),
    db.select().from(formasPagamento).where(eq(formasPagamento.userId, userId)).orderBy(asc(formasPagamento.id)),
  ]);
  const pagas = gs.length
    ? await db.select().from(parcelasPagas).where(inArray(parcelasPagas.gastoId, gs.map((g) => g.id)))
    : [];
  const porGasto = new Map<string, (string | number)[]>();
  for (const p of pagas) {
    const lista = porGasto.get(p.gastoId) ?? [];
    lista.push(/^\d+$/.test(p.ref) ? Number(p.ref) : p.ref);
    porGasto.set(p.gastoId, lista);
  }

  return {
    gastos: gs.map((g) => ({
      id: g.id,
      desc: g.descricao,
      total: g.total,
      n: g.parcelas,
      fixo: g.fixo,
      inicio: g.inicio,
      fim: g.fim ?? "",
      cat: g.categoria,
      forma: g.forma,
      pagas: porGasto.get(g.id) ?? [],
    })),
    receitas: rs.map((r) => ({ id: r.id, desc: r.descricao, valor: r.valor, inicio: r.inicio, fixa: r.fixa })),
    cats: cs.map((c) => ({ nome: c.nome, emoji: c.emoji })),
    formas: fs.map((f) => f.nome),
  };
}

async function gastoDoUsuario(userId: string, id: string) {
  const [g] = await db.select().from(gastos).where(and(eq(gastos.id, id), eq(gastos.userId, userId)));
  if (!g) throw new HttpError(404, "Gasto não encontrado");
  return g;
}

async function importar(userId: string, b: any) {
  const gs = Array.isArray(b?.gastos) ? b.gastos.slice(0, 5000) : [];
  const rs = Array.isArray(b?.receitas) ? b.receitas.slice(0, 5000) : [];
  const cs = Array.isArray(b?.cats) ? b.cats.slice(0, 500).map(lerCategoria) : [];
  const fs = Array.isArray(b?.formas) ? b.formas.slice(0, 500).map((f: unknown) => texto(f, "forma", 100)) : [];

  const linhasG = gs.map((g: any) => ({ id: crypto.randomUUID(), userId, ...lerGasto(g), pagas: g?.pagas }));
  const linhasR = rs.map((r: any) => ({ id: crypto.randomUUID(), userId, ...lerReceita(r) }));
  const linhasP: { gastoId: string; ref: string }[] = [];
  for (const g of linhasG) {
    const refs = new Set<string>();
    for (const p of Array.isArray(g.pagas) ? g.pagas : []) {
      try {
        const ref = refParcela(p);
        if (refValida(ref, g.fixo, g.parcelas)) refs.add(ref);
      } catch {}
    }
    refs.forEach((ref) => linhasP.push({ gastoId: g.id, ref }));
  }

  await db.transaction(async (tx) => {
    const [jaTemG] = await tx.select({ id: gastos.id }).from(gastos).where(eq(gastos.userId, userId)).limit(1);
    const [jaTemR] = await tx.select({ id: receitas.id }).from(receitas).where(eq(receitas.userId, userId)).limit(1);
    if (jaTemG || jaTemR) throw new HttpError(409, "Esta conta já tem dados salvos");

    if (cs.length) {
      await tx.delete(categorias).where(eq(categorias.userId, userId));
      await tx.insert(categorias).values(cs.map((c: any) => ({ userId, ...c }))).onConflictDoNothing();
    }
    if (fs.length) {
      await tx.delete(formasPagamento).where(eq(formasPagamento.userId, userId));
      await tx.insert(formasPagamento).values(fs.map((nome: string) => ({ userId, nome }))).onConflictDoNothing();
    }
    for (const { pagas: _p, ...g } of linhasG) await tx.insert(gastos).values(g);
    for (const r of linhasR) await tx.insert(receitas).values(r);
    if (linhasP.length) await tx.insert(parcelasPagas).values(linhasP);
  });
}

async function handle(req: Request): Promise<Response> {
  const partes = new URL(req.url).pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const [recurso, idBruto, sub] = partes;
  const metodo = req.method;
  const corpo = async () => {
    try {
      return await req.json();
    } catch {
      throw ruim("Corpo da requisição inválido");
    }
  };
  const ok = () => Response.json({ ok: true });

  // Rotas públicas de login/sessão
  if (recurso === "auth") {
    if (idBruto === "me" && metodo === "GET") {
      const email = verificarToken(req);
      return Response.json({ user: email ? { email } : null });
    }
    if (idBruto === "login" && metodo === "POST") {
      const b = await corpo();
      const email = texto(b?.email, "email", 150).toLowerCase();
      const senha = texto(b?.senha, "senha", 150);
      const senhaEsperada = process.env.APP_PASSWORD;
      if (senhaEsperada && senha !== senhaEsperada) {
        throw new HttpError(401, "Senha incorreta.");
      }
      if (!senhaEsperada && senha.length < 6) {
        throw new HttpError(422, "A senha precisa ter pelo menos 6 caracteres.");
      }
      return Response.json(
        { user: { email } },
        { headers: { "Set-Cookie": cookieHeader(assinarToken(email), 60 * 60 * 24 * 30) } },
      );
    }
    if (idBruto === "logout" && metodo === "POST") {
      return Response.json({ ok: true }, { headers: { "Set-Cookie": cookieHeader("", 0) } });
    }
  }

  // Rotas protegidas
  const userId = verificarToken(req);
  if (!userId) return Response.json({ erro: "Faça login para continuar" }, { status: 401 });

  if (recurso === "dados" && metodo === "GET" && !idBruto) {
    return Response.json(await carregar(userId));
  }

  if (recurso === "importar" && metodo === "POST") {
    await importar(userId, await corpo());
    return Response.json(await carregar(userId));
  }

  if (recurso === "gastos") {
    if (!idBruto && metodo === "POST") {
      const b = await corpo();
      const id = uuid(b?.id);
      await db.insert(gastos).values({ id, userId, ...lerGasto(b) });
      return ok();
    }
    const id = uuid(idBruto);
    if (sub === "pagas" && metodo === "PUT") {
      const b = await corpo();
      const g = await gastoDoUsuario(userId, id);
      const ref = refParcela(b?.ref);
      if (!refValida(ref, g.fixo, g.parcelas)) throw ruim("Parcela inválida");
      if (b?.pago === true) await db.insert(parcelasPagas).values({ gastoId: id, ref }).onConflictDoNothing();
      else await db.delete(parcelasPagas).where(and(eq(parcelasPagas.gastoId, id), eq(parcelasPagas.ref, ref)));
      return ok();
    }
    if (!sub && metodo === "PUT") {
      const dados = lerGasto(await corpo());
      await gastoDoUsuario(userId, id);
      await db.update(gastos).set(dados).where(and(eq(gastos.id, id), eq(gastos.userId, userId)));
      const refs = await db.select().from(parcelasPagas).where(eq(parcelasPagas.gastoId, id));
      const invalidas = refs.filter((p) => !refValida(p.ref, dados.fixo, dados.parcelas)).map((p) => p.ref);
      if (invalidas.length)
        await db.delete(parcelasPagas).where(and(eq(parcelasPagas.gastoId, id), inArray(parcelasPagas.ref, invalidas)));
      return ok();
    }
    if (!sub && metodo === "DELETE") {
      await db.delete(gastos).where(and(eq(gastos.id, id), eq(gastos.userId, userId)));
      return ok();
    }
  }

  if (recurso === "receitas") {
    if (!idBruto && metodo === "POST") {
      const b = await corpo();
      await db.insert(receitas).values({ id: uuid(b?.id), userId, ...lerReceita(b) });
      return ok();
    }
    const id = uuid(idBruto);
    if (metodo === "PATCH") {
      const b = await corpo();
      if (typeof b?.fixa !== "boolean") throw ruim('Campo "fixa" inválido');
      await db.update(receitas).set({ fixa: b.fixa }).where(and(eq(receitas.id, id), eq(receitas.userId, userId)));
      return ok();
    }
    if (metodo === "DELETE") {
      await db.delete(receitas).where(and(eq(receitas.id, id), eq(receitas.userId, userId)));
      return ok();
    }
  }

  if (recurso === "formas" && !idBruto) {
    const b = await corpo();
    const nome = texto(b?.nome, "nome", 100);
    if (metodo === "POST") {
      await db.insert(formasPagamento).values({ userId, nome }).onConflictDoNothing();
      return ok();
    }
    if (metodo === "DELETE") {
      await db.delete(formasPagamento).where(and(eq(formasPagamento.userId, userId), eq(formasPagamento.nome, nome)));
      return ok();
    }
  }

  if (recurso === "categorias" && !idBruto) {
    const b = await corpo();
    if (metodo === "POST") {
      await db.insert(categorias).values({ userId, ...lerCategoria(b) }).onConflictDoNothing();
      return ok();
    }
    if (metodo === "DELETE") {
      const nome = texto(b?.nome, "nome", 100);
      await db.delete(categorias).where(and(eq(categorias.userId, userId), eq(categorias.nome, nome)));
      return ok();
    }
  }

  return Response.json({ erro: "Rota não encontrada" }, { status: 404 });
}

export async function GET(req: Request) { return executar(req); }
export async function POST(req: Request) { return executar(req); }
export async function PUT(req: Request) { return executar(req); }
export async function PATCH(req: Request) { return executar(req); }
export async function DELETE(req: Request) { return executar(req); }

async function executar(req: Request): Promise<Response> {
  try {
    const res = await handle(req);
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (e: any) {
    if (e instanceof HttpError) return Response.json({ erro: e.message }, { status: e.status });
    console.error(e);
    return Response.json({ erro: "Erro interno" }, { status: 500 });
  }
}