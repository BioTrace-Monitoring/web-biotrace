const criteriosModel = require("../models/criteriosChamadosModel");
const localizacaoModel = require("../models/localizacaoModel");
const baseModel = require("../models/baseModel");

function normalizarDados(dados, idEmpresa) {
    if (!Array.isArray(dados?.funcionarios) ||
        (dados.empresaId != null && dados.empresaId !== idEmpresa)) {
        throw new Error("Resposta incompatível com o contrato da API Java.");
    }

    return {
        empresaId: idEmpresa,
        funcionarios: dados.funcionarios.map(funcionario => {
            if (!funcionario?.id || typeof funcionario.nome !== "string" ||
                !funcionario.nome.trim() || !Array.isArray(funcionario.chamados)) {
                throw new Error("Funcionário inválido na resposta da API Java.");
            }

            return {
                id: String(funcionario.id),
                nome: funcionario.nome.trim(),
                cargo: funcionario.cargo ?? null,
                baseId: null,
                chamados: funcionario.chamados.map(normalizarChamado)
            };
        })
    };
}

function normalizarChamado(chamado) {
    var resolvido = Date.parse(chamado?.resolvidoEm);
    if (!chamado?.id || (chamado.resolvidoEm != null && !Number.isFinite(resolvido))) {
        throw new Error("Chamado inválido na resposta da API Java.");
    }

    var criado = Date.parse(chamado.criadoEm);
    var inicio = Date.parse(chamado.inicioAtendimento);
    var duracao = Number.isFinite(inicio) && resolvido >= inicio
        ? (resolvido - inicio) / 60000 : null;
    var deslocamento = chamado.deslocamentoEstimadoMinutos;
    if (!Number.isFinite(deslocamento) || deslocamento < 0) deslocamento = null;

    return {
        id: String(chamado.id),
        equipamento: chamado.equipamento ?? null,
        nomeHospital: typeof chamado.nomeHospital === "string" ? chamado.nomeHospital.trim() || null : null,
        status: chamado.status ?? null,
        criadoEm: Number.isFinite(criado) ? new Date(criado).toISOString() : null,
        baseId: null,
        inicioAtendimento: Number.isFinite(inicio) ? new Date(inicio).toISOString() : null,
        resolvidoEm: Number.isFinite(resolvido) ? new Date(resolvido).toISOString() : null,
        tempoAtendimento: duracao === null ? null : Math.round(duracao),
        deslocamento,
        tempoAjustado: duracao !== null && deslocamento !== null && duracao >= deslocamento
            ? Math.round(duracao - deslocamento) : null
    };
}

function partesNomeFuncionario(nome) {
    return (nome ?? "").normalize("NFD").replace(/\p{M}/gu, "")
        .toLocaleLowerCase("pt-BR").match(/[\p{L}\p{N}]+/gu) ?? [];
}

function mesmoNomeFuncionario(a, b) {
    const primeiro = partesNomeFuncionario(a);
    const segundo = partesNomeFuncionario(b);
    if (!primeiro.length || !segundo.length) return false;
    if (primeiro.join(" ") === segundo.join(" ")) return true;

    const [curto, longo] = primeiro.length <= segundo.length ? [primeiro, segundo] : [segundo, primeiro];
    return new Set(curto).size >= 2 &&
        (curto.length === longo.length || curto[0] === longo[0]) &&
        curto.every(parte => longo.includes(parte));
}

async function aplicarHistoricoAlocacoes(dados) {
    const [cadastro, historico] = await Promise.all([
        baseModel.listarFuncionarios(dados.empresaId),
        baseModel.listarHistoricoAlocacoes(dados.empresaId)
    ]);
    const porUsuario = new Map();
    for (const alocacao of historico) {
        if (!porUsuario.has(alocacao.usuarioId)) porUsuario.set(alocacao.usuarioId, []);
        porUsuario.get(alocacao.usuarioId).push(alocacao);
    }

    for (const funcionario of dados.funcionarios) {
        const correspondencias = cadastro.filter(item => mesmoNomeFuncionario(item.nome, funcionario.nome));
        const [usuario] = correspondencias;
        const vinculado = correspondencias.length === 1 &&
            dados.funcionarios.filter(item => mesmoNomeFuncionario(item.nome, usuario.nome)).length === 1;
        const alocacoes = vinculado ? porUsuario.get(usuario.id) ?? [] : [];
        funcionario.baseId = vinculado ? usuario.baseId : null;

        for (const chamado of funcionario.chamados) {
            const instante = Date.parse(chamado.inicioAtendimento);
            const vigentes = alocacoes.filter(({ inicio, fim }) =>
                instante >= Number(inicio) && (fim === null || instante < Number(fim))
            );
            chamado.baseId = vigentes.length === 1 ? vigentes[0].baseId : null;
        }
    }
}

async function listarChamados(req, res) {
    var idEmpresa = Number(req.params.idEmpresa);
    if (!Number.isSafeInteger(idEmpresa) || idEmpresa <= 0) {
        return res.status(400).json({ mensagem: "ID da empresa inválido." });
    }
    if (Number(req.usuario.fk_empresa) !== idEmpresa) {
        return res.status(403).json({ mensagem: "A empresa não corresponde à sua sessão." });
    }

    var empresaIntegrada = Number(process.env.JAVA_CHAMADOS_EMPRESA_ID);
    if (!Number.isSafeInteger(empresaIntegrada) || empresaIntegrada <= 0) {
        return res.status(503).json({ mensagem: "A empresa da integração com o Jira não está configurada." });
    }
    if (idEmpresa !== empresaIntegrada) {
        return res.status(404).json({
            codigo: "JIRA_EMPRESA_NAO_CONFIGURADA",
            mensagem: `A empresa ${idEmpresa} não possui integração com o Jira configurada.`
        });
    }

    var endereco = process.env.JAVA_CHAMADOS_URL;
    var url;
    try {
        if (!endereco || endereco.includes("{idEmpresa}")) {
            throw new Error("Informe a URL fixa da API Java.");
        }
        url = new URL(endereco);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
            throw new Error("Protocolo inválido.");
        }
    } catch {
        return res.status(503).json({ mensagem: "A API Java de chamados não está configurada." });
    }

    let dados;
    try {
        var resposta = await fetch(url, {
            headers: { Accept: "application/json" },
            redirect: "error",
            signal: AbortSignal.timeout(15000)
        });
        if (!resposta.ok) {
            console.error("A API Java de chamados retornou HTTP", resposta.status, "para a empresa", idEmpresa);
            if (resposta.status === 404) {
                var falha = await resposta.json().catch(() => null);
                if (falha?.codigo === "JIRA_EMPRESA_NAO_CONFIGURADA") {
                    return res.status(404).json({
                        codigo: "JIRA_EMPRESA_NAO_CONFIGURADA",
                        mensagem: `A empresa ${idEmpresa} não possui integração com o Jira configurada.`
                    });
                }
            }
            return res.status(502).json({ mensagem: "A API Java não conseguiu retornar os chamados." });
        }

        dados = normalizarDados(await resposta.json(), idEmpresa);
    } catch (erro) {
        console.error("Erro ao consultar a API Java de chamados:", erro.name);
        if (erro.name === "TimeoutError") {
            return res.status(504).json({ mensagem: "A API Java demorou para responder." });
        }
        return res.status(502).json({ mensagem: "Não foi possível obter os chamados da API Java." });
    }

    try {
        await aplicarHistoricoAlocacoes(dados);
    } catch (erro) {
        console.error("Erro ao consultar histórico de alocação:", erro.code || erro.name);
    }
    return res.json(dados);
}

async function gerenciarCriterios(req, res) {
    const idEmpresa = Number(req.params.idEmpresa);
    const idUsuario = Number(req.usuario.id);
    if (!Number.isSafeInteger(idEmpresa) || idEmpresa <= 0) {
        return res.status(400).json({ mensagem: "ID da empresa inválido." });
    }
    if (!Number.isSafeInteger(idUsuario) || idUsuario <= 0 || Number(req.usuario.fk_empresa) !== idEmpresa) {
        return res.status(403).json({ mensagem: "A empresa não corresponde à sua sessão." });
    }

    try {
        if (await localizacaoModel.buscarEmpresaDoUsuario(idUsuario) !== idEmpresa) {
            return res.status(403).json({ mensagem: "O usuário não pertence mais a esta empresa." });
        }
        if (req.method === "GET") return res.json(await criteriosModel.buscar(idEmpresa));

        const { eficiente, intermediario } = req.body ?? {};
        if (!Number.isInteger(eficiente) || !Number.isInteger(intermediario) ||
            eficiente < 60 || eficiente >= intermediario || intermediario > 720) {
            return res.status(400).json({ mensagem: "Informe limites inteiros entre 60 e 720 min, em ordem crescente." });
        }
        await criteriosModel.salvar(idEmpresa, { eficiente, intermediario });
        return res.json({ eficiente, intermediario });
    } catch (erro) {
        console.error("Erro ao acessar critérios de eficiência:", erro.code || erro.name);
        return res.status(500).json({ mensagem: "Não foi possível acessar os critérios de eficiência." });
    }
}

module.exports = { listarChamados, gerenciarCriterios };
