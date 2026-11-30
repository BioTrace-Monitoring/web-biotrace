var express = require("express");
var router = express.Router();
var localizacaoController = require("../controllers/localizacaoController");
var { verificarToken } = require("../middlewares/authMiddleware");
var { verificarSessao } = require("../middlewares/sessaoMiddleware");

function verificarAcesso(req, res, next) {
    return req.get("authorization") ? verificarToken(req, res, next) : verificarSessao(req, res, next);
}

router.get("/locais/:idUsuario", verificarAcesso, localizacaoController.listarLocais);
router.get("/trajeto/:baseId/:hospitalId", verificarAcesso, localizacaoController.calcularTrajeto);

module.exports = router;
