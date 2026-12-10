const $ = (id) => document.getElementById(id);

function msg(texto, erro = false) {
  $("aMsg").textContent = texto || "";
  $("aMsg").classList.toggle("neg", !!erro);
}

function mostrarTela(qual) {
  $("auth").hidden = false;
  $("app").hidden = true;
  $("fLogin").hidden = qual !== "login";
  $("fSenha").hidden = true;
  if ($("aModo")) $("aModo").hidden = true;
  if ($("aEsqueci")) $("aEsqueci").hidden = true;
}

function entrar(user) {
  $("auth").hidden = true;
  $("app").hidden = false;
  window.app.entrar(user);
}

$("fLogin").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("aEmail").value.trim();
  const senha = $("aSenha").value;
  const btn = $("aBtn");
  btn.disabled = true;
  msg("Entrando…");
  try {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, senha }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.erro || "Não foi possível entrar.");
    $("aSenha").value = "";
    msg("");
    entrar(data.user);
  } catch (err) {
    msg(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

window.auth = {
  async renovar() {},
  async sair() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    window.app.sair();
    mostrarTela("login");
  },
  expirou() {
    window.app.sair();
    mostrarTela("login");
    msg("Sua sessão expirou. Entre novamente.", true);
  },
};

async function iniciar() {
  mostrarTela("carregando");
  msg("Carregando…");
  try {
    const res = await fetch("/api/auth/me");
    const data = await res.json();
    if (data.user) {
      entrar(data.user);
      return;
    }
  } catch {}
  mostrarTela("login");
  msg("");
}

iniciar();