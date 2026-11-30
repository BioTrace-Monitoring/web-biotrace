const express = require("express");
const relatorioController = require("../controllers/relatorioController");

const router = express.Router();

router.post("/", relatorioController.solicitar);
router.get("/:relatorio_id", relatorioController.buscarStatus);

module.exports = router;
