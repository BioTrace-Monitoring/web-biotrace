var express = require("express");
var router = express.Router();
var chamadosController = require("../controllers/chamadosController");
var { verificarToken } = require("../middlewares/authMiddleware");

router.get("/operacional/*", verificarToken, chamadosController.consultarOperacional);
router.route("/:idEmpresa/criterios")
    .get(verificarToken, chamadosController.gerenciarCriterios)
    .put(verificarToken, chamadosController.gerenciarCriterios);
router.get("/:idEmpresa", verificarToken, chamadosController.listarChamados);

module.exports = router;
