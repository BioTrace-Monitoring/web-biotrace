const database = require("../database/config");

async function buscarStatus(id, empresaId) {
    const registros = await database.executar(`
        SELECT relatorio_id, fk_empresa AS empresa_id, status, url_download, mensagem,
               DATE_FORMAT(expira_em, '%Y-%m-%dT%H:%i:%s.%fZ') AS expira_em
        FROM relatorio
        WHERE relatorio_id = ? AND fk_empresa = ?
    `, [id, empresaId]);

    return registros[0];
}

module.exports = { buscarStatus };
