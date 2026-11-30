var express = require("express");
var router = express.Router();
var chamadosController = require("../controllers/chamadosController");
var { verificarSessao } = require("../middlewares/sessaoMiddleware");

router.get("/operacional/*", verificarSessao, chamadosController.consultarOperacional);
router.route("/:idEmpresa/criterios")
    .get(verificarSessao, chamadosController.gerenciarCriterios)
    .put(verificarSessao, chamadosController.gerenciarCriterios);
router.get("/:idEmpresa", verificarSessao, chamadosController.listarChamados);

module.exports = router;
