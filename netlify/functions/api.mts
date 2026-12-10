import type { Config, Context } from "@netlify/functions";
import { getUser, verifyRequestOrigin } from "@netlify/identity";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import { categorias, formasPagamento, gastos, parcelasPagas, receitas, usuarios } from "../../db/schema.js";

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

// Mantém só as marcações de pagamento que fazem sentido para o tipo do gasto.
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

// ---------- importação dos dados antigos do navegador ----------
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
      } catch {
        /* marcação inválida: ignora */
      }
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
    // insere um por um para preservar a ordem de cadastro
    for (const { pagas: _p, ...g } of linhasG) await tx.insert(gastos).values(g);
    for (const r of linhasR) await tx.insert(receitas).values(r);
    if (linhasP.length) await tx.insert(parcelasPagas).values(linhasP);
  });
}

// ---------- roteamento ----------
async function rotear(req: Request, userId: string): Promise<Response> {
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

export default async (req: Request, _context: Context) => {
  try {
    if (req.method !== "GET") verifyRequestOrigin(req);
    const user = await getUser();
    if (!user) return Response.json({ erro: "Faça login para continuar" }, { status: 401 });
    const res = await rotear(req, user.id);
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (e: any) {
    if (e instanceof HttpError) return Response.json({ erro: e.message }, { status: e.status });
    if (e?.name === "AuthError" && e?.status === 403) return Response.json({ erro: "Origem não permitida" }, { status: 403 });
    console.error(e);
    return Response.json({ erro: "Erro interno" }, { status: 500 });
  }
};

export const config: Config = {
  path: "/api/*",
};
