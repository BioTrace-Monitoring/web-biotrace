var express = require("express");
var router = express.Router();
var billingController = require("../controllers/billingController");

// Restringir o acesso ao ambiente de testes local
function verificarAcessoLocal(req, res, next) {
    var endereco = req.socket.remoteAddress;

    var acessoLocal =
        endereco === "127.0.0.1" ||
        endereco === "::1" ||
        endereco === "::ffff:127.0.0.1";

    if (process.env.BILLING_TESTE_LOCAL !== "true" || !acessoLocal) {
        return res.status(403).json({
            erro: "Acesso não autorizado."
        });
    }

    next();
}

// Consultar os custos armazenados no S3
router.get(
    "/custos",
    verificarAcessoLocal,
    billingController.buscarCustos
);

// Solicitar a atualização dos custos
router.post(
    "/atualizar",
    verificarAcessoLocal,
    billingController.atualizarCustos
);

module.exports = router;