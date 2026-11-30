b_usuario.innerHTML = `Olá, ${localStorage.NOME_USUARIO}`;

async function limparSessao() {
    sessionStorage.clear();
    localStorage.clear();
    await fetch('/usuario/sair', { method: 'POST', signal: AbortSignal.timeout(3000) }).catch(() => {});
    window.location.href = "/"
}
