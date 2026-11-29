var billingModel = require("../models/billingModel");

// Intervalo mínimo de 24 horas em milissegundos
var INTERVALO_ATUALIZACAO = 24 * 60 * 60 * 1000;

// Controle de atualizações simultâneas
var atualizando = false;

// Buscar os custos armazenados no S3
async function buscarCustos(req, res) {
    try {
        var dados = await billingModel.buscarCustos();

        res.set("Cache-Control", "no-store");
        res.status(200).json(dados);

    } catch (erro) {
        console.error("Erro ao buscar custos AWS:", erro);

        res.status(500).json({
            erro: "Não foi possível consultar os custos da AWS."
        });
    }
}

// Atualizar os custos através da Lambda
async function atualizarCustos(req, res) {

    if (atualizando) {
        return res.status(409).json({
            erro: "Já existe uma atualização em andamento."
        });
    }

    atualizando = true;

    try {
        var dados = await billingModel.buscarCustos();

        var ultimaAtualizacao = new Date(dados.updatedAt).getTime();
        var agora = Date.now();

        if (!Number.isFinite(ultimaAtualizacao)) {
            throw new Error("Data da última atualização inválida.");
        }

        var tempoDecorrido = agora - ultimaAtualizacao;

        // Verificar se já passaram 24 horas
        if (tempoDecorrido < INTERVALO_ATUALIZACAO) {

            var proximaAtualizacao = new Date(
                ultimaAtualizacao + INTERVALO_ATUALIZACAO
            );

            return res.status(429).json({
                erro: "Os dados já foram atualizados nas últimas 24 horas.",
                updatedAt: dados.updatedAt,
                nextUpdateAt: proximaAtualizacao.toISOString()
            });
        }

        // Executar a Lambda e buscar os novos dados
        var dadosAtualizados = await billingModel.atualizarCustos();

        res.set("Cache-Control", "no-store");
        res.status(200).json(dadosAtualizados);

    } catch (erro) {
        console.error("Erro ao atualizar custos AWS:", erro);

        res.status(500).json({
            erro: "Não foi possível atualizar os custos da AWS."
        });

    } finally {
        atualizando = false;
    }
}

module.exports = {
    buscarCustos,
    atualizarCustos
};