const relatorioModel = require("../models/relatorioModel");

const UUID_RELATORIO = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const COMPONENTES = ["all", "cpu", "memoria", "disco"];

function empresaValida(id) {
    return Number.isInteger(id) && id > 0 && id <= 2147483647;
}

function relatorioValido(id) {
    return typeof id === "string" && UUID_RELATORIO.test(id);
}

function urlHttps(valor) {
    if (typeof valor !== "string") return false;

    try {
        const url = new URL(valor);
        return url.protocol === "https:" && !url.username && !url.password;
    } catch {
        return false;
    }
}

async function solicitar(req, res) {
    const { empresa_id: empresaId, dias, componente } = req.body || {};
    if (!empresaValida(empresaId) || ![7, 30, 90].includes(dias) || !COMPONENTES.includes(componente)) {
        return res.status(400).json({ erro: "Empresa, período ou componente inválido." });
    }

    const endereco = process.env.LAMBDA_RELATORIOS_URL;
    if (!urlHttps(endereco)) {
        return res.status(503).json({ erro: "A geração de relatórios ainda não foi configurada." });
    }

    try {
        const resposta = await fetch(endereco, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tipo: "SOLICITAR_RELATORIO", empresa_id: empresaId, dias, componente }),
            redirect: "error",
            signal: AbortSignal.timeout(15000)
        });
        if (!resposta.ok) {
            throw new Error(`Lambda retornou HTTP ${resposta.status}.`);
        }

        const resultado = await resposta.json();
        if (resultado.status !== "ACEITO" || !relatorioValido(resultado.relatorio_id)) {
            throw new Error("Resposta de aceite inválida.");
        }
        return res.json({ relatorio_id: resultado.relatorio_id, status: "ACEITO" });
    } catch (erro) {
        console.error("Erro ao solicitar relatório:", erro.message);
        return res.status(502).json({ erro: "Não foi possível iniciar a geração do relatório." });
    }
}

async function buscarStatus(req, res) {
    const { relatorio_id: id } = req.params;
    const empresa = req.query.empresa_id;
    const empresaId = typeof empresa === "string" && /^\d+$/.test(empresa) ? Number(empresa) : NaN;
    res.set("Cache-Control", "no-store");

    if (!relatorioValido(id) || !empresaValida(empresaId)) {
        return res.status(400).json({ erro: "Identificador ou empresa inválida." });
    }

    try {
        const relatorio = await relatorioModel.buscarStatus(id, empresaId);
        if (!relatorio) {
            return res.status(404).json({ erro: "Resultado do relatório ainda indisponível." });
        }
        if (relatorio.status === "CONCLUIDO" && !(Date.parse(relatorio.expira_em) > Date.now())) {
            relatorio.url_download = null;
        }
        return res.json(relatorio);
    } catch (erro) {
        console.error("Erro ao consultar relatório:", erro.code);
        return res.status(500).json({ erro: "Não foi possível consultar o relatório." });
    }
}

module.exports = { solicitar, buscarStatus };
