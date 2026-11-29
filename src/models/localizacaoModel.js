var database = require("../database/config");

async function buscarEmpresaDoUsuario(idUsuario) {
    var instrucaoSql = `
        SELECT fk_empresa
        FROM usuario
        WHERE id_usuario = ?
        LIMIT 1;
    `;

    var usuarios = await database.executar(instrucaoSql, [idUsuario]);
    return usuarios.length ? Number(usuarios[0].fk_empresa) : null;
}

async function listarLocais(idEmpresa, somenteBases = false) {
    var basesSql = `
        SELECT 'base' AS tipo, id_base AS id,
               CONVERT(nome_base USING utf8mb4) COLLATE utf8mb4_unicode_ci AS nome,
               CONVERT(cep USING utf8mb4) COLLATE utf8mb4_unicode_ci AS cep,
               CONVERT(numero USING utf8mb4) COLLATE utf8mb4_unicode_ci AS numero
        FROM base
        WHERE fk_empresa = ?
    `;

    if (somenteBases) return database.executar(basesSql + " ORDER BY nome, id;", [idEmpresa]);

    var hospitaisSql = `
        SELECT 'hospital' AS tipo, h.id_hospital AS id,
               CONVERT(h.nome_hospital USING utf8mb4) COLLATE utf8mb4_unicode_ci AS nome,
               CONVERT(h.cep USING utf8mb4) COLLATE utf8mb4_unicode_ci AS cep,
               CONVERT(h.numero USING utf8mb4) COLLATE utf8mb4_unicode_ci AS numero
        FROM hospital h
    `;
    var locaisSql = basesSql + " UNION ALL " + hospitaisSql;
    var parametros = [idEmpresa, idEmpresa];
    try {
        return await database.executar(locaisSql + " WHERE h.fk_empresa = ? ORDER BY tipo, nome;", parametros);
    } catch (erro) {
        // O schema de desenvolvimento associa hospitais à empresa pelos equipamentos.
        if (erro.code !== "ER_BAD_FIELD_ERROR" || !erro.sqlMessage?.includes("h.fk_empresa")) throw erro;
        return database.executar(locaisSql + `
            WHERE EXISTS (
                SELECT 1 FROM equipamento e
                WHERE e.fk_hospital = h.id_hospital AND e.fk_empresa = ?
            )
            ORDER BY tipo, nome;
        `, parametros);
    }
}

module.exports = {
    buscarEmpresaDoUsuario,
    listarLocais
};
