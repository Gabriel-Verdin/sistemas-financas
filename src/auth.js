import {
  login,
  signup,
  logout,
  getUser,
  handleAuthCallback,
  onAuthChange,
  requestPasswordRecovery,
  updateUser,
  acceptInvite,
  refreshSession,
  AUTH_EVENTS,
  AuthError,
  MissingIdentityError,
} from "@netlify/identity";

const $ = (id) => document.getElementById(id);
let modo = "entrar"; // "entrar" | "criar" | "recuperar"
let tokenConvite = null;

function msg(texto, erro = false) {
  $("aMsg").textContent = texto || "";
  $("aMsg").classList.toggle("neg", !!erro);
}

function mostrarTela(qual) {
  // qual: "login" | "senha" | "carregando"
  $("auth").hidden = false;
  $("app").hidden = true;
  $("fLogin").hidden = qual !== "login";
  $("fSenha").hidden = qual !== "senha";
}

function ajustarModo(m) {
  modo = m;
  const criar = m === "criar",
    rec = m === "recuperar";
  $("aSenhaL").hidden = rec;
  $("aSenha").required = !rec;
  $("aSenha").autocomplete = criar ? "new-password" : "current-password";
  $("aBtn").textContent = criar ? "Criar conta" : rec ? "Enviar link de recuperação" : "Entrar";
  $("aModo").textContent = criar || rec ? "Já tenho conta: entrar" : "Não tem conta? Criar conta";
  $("aEsqueci").hidden = m !== "entrar";
  $("authSub").textContent = criar
    ? "Crie sua conta para salvar seus dados na nuvem."
    : rec
      ? "Enviaremos um link para você criar uma nova senha."
      : "Entre para ver seus dados no PC e no celular.";
  msg("");
}

function erroAmigavel(e) {
  if (e instanceof MissingIdentityError) return "O login não está disponível neste ambiente.";
  if (e instanceof AuthError) {
    const t = (e.message || "").toLowerCase();
    if (t.includes("not confirmed")) return "Confirme seu e-mail antes de entrar. Verifique sua caixa de entrada.";
    if (e.status === 401 || e.status === 400) return "E-mail ou senha incorretos.";
    if (e.status === 403) return "Novos cadastros estão desativados. Peça um convite.";
    if (e.status === 422) return "Dados inválidos. A senha precisa ter pelo menos 6 caracteres.";
    if (e.status === 429) return "Muitas tentativas. Verifique seu e-mail ou tente de novo em alguns minutos.";
    return e.message || "Não foi possível concluir.";
  }
  return "Falha de conexão. Tente novamente.";
}

function entrar(user) {
  $("auth").hidden = true;
  $("app").hidden = false;
  window.app.entrar(user);
}

$("aModo").onclick = () => ajustarModo(modo === "entrar" ? "criar" : "entrar");
$("aEsqueci").onclick = () => ajustarModo("recuperar");

$("fLogin").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("aEmail").value.trim(),
    senha = $("aSenha").value;
  const btn = $("aBtn");
  btn.disabled = true;
  msg("Aguarde…");
  try {
    if (modo === "recuperar") {
      await requestPasswordRecovery(email);
      msg("Se houver uma conta com esse e-mail, você vai receber um link para criar uma nova senha.");
    } else if (modo === "criar") {
      const user = await signup(email, senha);
      if (user.emailVerified || user.confirmedAt) entrar(user);
      else {
        ajustarModo("entrar");
        msg("Conta criada! Abra o link que enviamos para o seu e-mail para confirmar e depois entre aqui.");
      }
    } else {
      entrar(await login(email, senha));
      $("aSenha").value = "";
    }
  } catch (err) {
    msg(erroAmigavel(err), true);
  } finally {
    btn.disabled = false;
  }
});

$("fSenha").addEventListener("submit", async (e) => {
  e.preventDefault();
  const senha = $("aNova").value;
  msg("Aguarde…");
  try {
    const user = tokenConvite ? await acceptInvite(tokenConvite, senha) : await updateUser({ password: senha });
    tokenConvite = null;
    $("fSenha").reset();
    msg("");
    entrar(user);
  } catch (err) {
    msg(erroAmigavel(err), true);
  }
});

window.auth = {
  // Garante que o token enviado à API ainda é válido antes de cada requisição.
  async renovar() {
    try {
      await refreshSession();
    } catch {
      /* sem conexão: a requisição em seguida mostra o erro */
    }
  },
  async sair() {
    try {
      await logout();
    } catch {
      /* os cookies são limpos mesmo se a chamada falhar */
    }
    window.app.sair();
    ajustarModo("entrar");
    mostrarTela("login");
  },
  expirou() {
    window.app.sair();
    ajustarModo("entrar");
    mostrarTela("login");
    msg("Sua sessão expirou. Entre novamente.", true);
  },
};

onAuthChange((evento) => {
  if (evento === AUTH_EVENTS.LOGOUT && !$("app").hidden) window.auth.expirou();
});

async function iniciar() {
  mostrarTela("carregando");
  msg("Carregando…");
  ajustarModo("entrar");
  try {
    const r = await handleAuthCallback();
    if (r?.type === "recovery") {
      mostrarTela("senha");
      $("authSub").textContent = "Crie uma nova senha para sua conta.";
      return;
    }
    if (r?.type === "invite") {
      tokenConvite = r.token;
      mostrarTela("senha");
      $("authSub").textContent = "Você foi convidado! Crie uma senha para ativar sua conta.";
      return;
    }
  } catch (err) {
    mostrarTela("login");
    msg(erroAmigavel(err), true);
    return;
  }
  const user = await getUser();
  if (user) entrar(user);
  else {
    mostrarTela("login");
    msg("");
  }
}

iniciar();
