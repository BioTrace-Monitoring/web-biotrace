const database = require("../database/config");

async function buscar(empresaId) {
    const [criterios] = await database.executar(`
        SELECT dias_criterio_1 AS eficiente, dias_criterio_2 AS intermediario
        FROM configuracao_criterio_empresa
        WHERE fk_empresa = ?;
    `, [empresaId]);
    return criterios ?? { eficiente: 180, intermediario: 360 };
}

function salvar(empresaId, { eficiente, intermediario }) {
    return database.executar(`
        INSERT INTO configuracao_criterio_empresa (fk_empresa, dias_criterio_1, dias_criterio_2)
        VALUES (?, ?, ?)
        ON DUPLICATE KEY UPDATE dias_criterio_1 = ?, dias_criterio_2 = ?;
    `, [empresaId, eficiente, intermediario, eficiente, intermediario]);
}

module.exports = { buscar, salvar };
