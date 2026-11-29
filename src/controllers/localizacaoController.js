var localizacaoModel = require("../models/localizacaoModel");
var geocodificacaoCep = require("../services/geocodificacaoCep");

const trajetosEmCache = new Map();
let filaOSRMPublico = Promise.resolve();
let proximaConsultaOSRM = 0;

function consultarOSRM(url) {
    const chave = url.href;
    const existente = trajetosEmCache.get(chave);
    if (existente && existente.expiraEm > Date.now()) return existente.consulta;

    const buscar = async () => {
        const resposta = await fetch(url, {
            headers: { "User-Agent": "BioTraceMap/1.0" },
            signal: AbortSignal.timeout(10000),
            redirect: "error"
        });
        const dados = await resposta.json();
        if (!resposta.ok || dados.code !== "Ok") throw new Error("Trajeto indisponível.");
        return dados.routes?.[0];
    };
    let consulta;
    if (url.hostname === "routing.openstreetmap.de") {
        consulta = filaOSRMPublico.then(async () => {
            const espera = proximaConsultaOSRM - Date.now();
            if (espera > 0) await new Promise(resolve => setTimeout(resolve, espera));
            proximaConsultaOSRM = Date.now() + 1100;
            return buscar();
        });
        filaOSRMPublico = consulta.catch(() => {});
    } else {
        consulta = buscar();
    }

    if (trajetosEmCache.size >= 500) trajetosEmCache.delete(trajetosEmCache.keys().next().value);
    trajetosEmCache.set(chave, { consulta, expiraEm: Date.now() + 24 * 60 * 60 * 1000 });
    consulta.catch(() => {
        if (trajetosEmCache.get(chave)?.consulta === consulta) trajetosEmCache.delete(chave);
    });
    return consulta;
}

async function listarLocais(req, res) {
    var idUsuario = Number(req.params.idUsuario);
    if (!Number.isSafeInteger(idUsuario) || idUsuario <= 0) {
        return res.status(400).json({
            mensagem: "ID do usuário inválido."
        });
    }

    if (Number(req.usuario.id) !== idUsuario || !(Number(req.usuario.fk_empresa) > 0)) {
        return res.status(403).json({ mensagem: "Usuário incompatível com a sessão." });
    }

    try {
        var idEmpresa = await localizacaoModel.buscarEmpresaDoUsuario(idUsuario);
        if (idEmpresa === null) {
            return res.status(404).json({
                mensagem: "Usuário não encontrado."
            });
        }
        if (!Number.isSafeInteger(idEmpresa) || idEmpresa <= 0 || idEmpresa !== Number(req.usuario.fk_empresa)) {
            return res.status(403).json({
                mensagem: "O usuário não está associado a uma empresa válida."
            });
        }

        var locais = await localizacaoModel.listarLocais(idEmpresa, req.query.tipo === "base");
        var geocodificados = [];

        for (var local of locais) {
            try {
                var localizacao = await geocodificacaoCep.geocodificarLocal(local);
                geocodificados.push({ ...local, ...localizacao });
            } catch (erroGeocodificacao) {
                console.error(
                    `Não foi possível geocodificar ${local.tipo} ${local.id}:`,
                    erroGeocodificacao.message
                );
                geocodificados.push({
                    ...local,
                    latitude: null,
                    longitude: null,
                    erroGeocodificacao: "Não foi possível obter as coordenadas deste local."
                });
            }
        }

        return res.status(200).json({
            empresaId: idEmpresa,
            bases: geocodificados.filter(local => local.tipo === "base"),
            hospitais: geocodificados.filter(local => local.tipo === "hospital")
        });
    } catch (erro) {
        console.error("Erro ao consultar locais da empresa:", erro.code || erro.name);
        return res.status(500).json({
            mensagem: "Não foi possível carregar as bases e os hospitais da empresa."
        });
    }
}

async function calcularTrajeto(req, res) {
    const empresa = Number(req.usuario.fk_empresa);
    const usuario = Number(req.usuario.id);
    const baseId = Number(req.params.baseId);
    const hospitalId = Number(req.params.hospitalId);
    if (![empresa, usuario, baseId, hospitalId].every(id => Number.isSafeInteger(id) && id > 0)) {
        return res.status(400).json({ mensagem: "Usuário ou locais do trajeto inválidos." });
    }
    const endereco = process.env.OSRM_URL;
    if (!endereco) return res.status(503).json({ mensagem: "Serviço de rotas ainda não configurado." });

    try {
        if (await localizacaoModel.buscarEmpresaDoUsuario(usuario) !== empresa) {
            return res.status(403).json({ mensagem: "Usuário incompatível com a empresa da sessão." });
        }
        const locais = await localizacaoModel.listarLocais(empresa);
        const base = locais.find(local => local.tipo === "base" && Number(local.id) === baseId);
        const hospital = locais.find(local => local.tipo === "hospital" && Number(local.id) === hospitalId);
        if (!base || !hospital) {
            return res.status(404).json({ mensagem: "Base ou hospital não encontrado nesta empresa." });
        }
        const pontos = await Promise.all([base, hospital].map(local => geocodificacaoCep.geocodificarLocal(local)));
        const coordenadas = pontos.map(ponto => `${ponto.longitude},${ponto.latitude}`).join(";");
        const url = new URL(`${endereco.replace(/\/+$/, "")}/route/v1/driving/${coordenadas}`);
        url.search = new URLSearchParams({ geometries: "geojson", overview: "full", generate_hints: "false" });
        const rota = await consultarOSRM(url);
        if (!Number.isFinite(rota?.duration) ||
            rota.duration < 0 || rota.geometry?.type !== "LineString" ||
            !Array.isArray(rota.geometry.coordinates) || rota.geometry.coordinates.length < 2 ||
            !rota.geometry.coordinates.every(ponto => Array.isArray(ponto) && ponto.length === 2 &&
                ponto.every(Number.isFinite) && Math.abs(ponto[0]) <= 180 && Math.abs(ponto[1]) <= 90)) {
            return res.status(502).json({ mensagem: "Nenhum trajeto viário disponível entre os locais." });
        }
        return res.json({ duracaoSegundos: rota.duration, geometria: rota.geometry });
    } catch (erro) {
        console.error("Erro ao calcular trajeto:", erro.code || erro.name);
        return res.status(502).json({ mensagem: "Não foi possível calcular o trajeto viário." });
    }
}

module.exports = { listarLocais, calcularTrajeto };
