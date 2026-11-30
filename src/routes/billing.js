var express = require("express");
var router = express.Router();
var billingController = require("../controllers/billingController");
var { verificarSessao } = require("../middlewares/sessaoMiddleware");

function verificarAcessoBilling(req, res, next) {
    var endereco = req.socket.remoteAddress;

    var acessoLocal =
        endereco === "127.0.0.1" ||
        endereco === "::1" ||
        endereco === "::ffff:127.0.0.1";

    var habilitado = process.env.AMBIENTE_PROCESSO === "producao" ||
        (process.env.BILLING_TESTE_LOCAL === "true" && acessoLocal);
    if (!habilitado || Number(req.usuario.fk_empresa) !== 1 || req.usuario.cargo !== "BioTrace") {
        return res.status(403).json({
            erro: "Acesso não autorizado."
        });
    }

    next();
}

router.use(verificarSessao, verificarAcessoBilling);

router.get("/custos", billingController.buscarCustos);
router.post("/atualizar", billingController.atualizarCustos);

module.exports = router;
