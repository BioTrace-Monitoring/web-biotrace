const { randomBytes } = require("node:crypto");

const nomeCookie = "biotrace_sessao";
const duracao = 60 * 60 * 1000;
const sessoes = new Map();

function idDaSessao(req) {
    return req.get("cookie")?.match(/(?:^|;\s*)biotrace_sessao=([a-f0-9]{64})(?:;|$)/)?.[1];
}

function opcoesCookie(req) {
    return { httpOnly: true, sameSite: "strict", secure: req.secure, path: "/" };
}

function apagarSessao(id) {
    const sessao = sessoes.get(id);
    if (sessao) clearTimeout(sessao.expiracao);
    sessoes.delete(id);
}

function iniciarSessao(req, res, usuario) {
    apagarSessao(idDaSessao(req));
    const id = randomBytes(32).toString("hex");
    const expiraEm = Date.now() + duracao;
    const expiracao = setTimeout(() => apagarSessao(id), duracao).unref();
    sessoes.set(id, { usuario, expiraEm, expiracao });
    res.cookie(nomeCookie, id, { ...opcoesCookie(req), maxAge: duracao });
}

function verificarSessao(req, res, next) {
    const id = idDaSessao(req);
    const sessao = sessoes.get(id);
    if (!sessao || Date.now() >= sessao.expiraEm) {
        apagarSessao(id);
        return res.status(401).json({ mensagem: "Faça login novamente para continuar." });
    }
    req.usuario = sessao.usuario;
    next();
}

function encerrarSessao(req, res) {
    apagarSessao(idDaSessao(req));
    res.clearCookie(nomeCookie, opcoesCookie(req));
    res.sendStatus(204);
}

module.exports = { iniciarSessao, verificarSessao, encerrarSessao };
