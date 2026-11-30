const database = require("../database/config");

function cadastrar(idEmpresa, nome, cep, numero) {
    return database.executar(`
        INSERT INTO base (fk_empresa, nome_base, cep, numero)
        VALUES (?, ?, ?, ?);
    `, [idEmpresa, nome, cep, numero]);
}

async function descadastrar(idEmpresa, idBase) {
    try {
        const resultado = await database.executar(`
            DELETE FROM base
            WHERE id_base = ? AND fk_empresa = ?
              AND NOT EXISTS (SELECT 1 FROM usuario WHERE fk_base = base.id_base)
              AND NOT EXISTS (SELECT 1 FROM historico_alocacao_base WHERE fk_base = base.id_base);
        `, [idBase, idEmpresa]);
        if (resultado.affectedRows) return "excluida";
    } catch (erro) {
        if (erro.code === "ER_ROW_IS_REFERENCED_2" || erro.code === "ER_ROW_IS_REFERENCED") return "vinculada";
        throw erro;
    }

    const [base] = await database.executar(
        "SELECT id_base FROM base WHERE id_base = ? AND fk_empresa = ?;",
        [idBase, idEmpresa]
    );
    return base ? "vinculada" : "inexistente";
}

function listarFuncionarios(idEmpresa) {
    return database.executar(`
        SELECT u.id_usuario AS id, u.nome_usuario AS nome, c.nome AS cargo,
               b.id_base AS baseId, b.nome_base AS baseNome
        FROM usuario u
        JOIN cargo c ON c.id_cargo = u.fk_cargo
        LEFT JOIN base b ON b.id_base = u.fk_base AND b.fk_empresa = u.fk_empresa
        WHERE u.fk_empresa = ? AND LOWER(TRIM(c.nome)) <> 'administrador'
        ORDER BY u.nome_usuario, u.id_usuario;
    `, [idEmpresa]);
}

function listarHistoricoAlocacoes(idEmpresa) {
    return database.executar(`
        SELECT h.fk_usuario AS usuarioId, h.fk_base AS baseId,
               TIMESTAMPDIFF(MICROSECOND, '1970-01-01', h.inicio_vigencia) DIV 1000 AS inicio,
               TIMESTAMPDIFF(MICROSECOND, '1970-01-01', h.fim_vigencia) DIV 1000 AS fim
        FROM historico_alocacao_base h
        JOIN usuario u ON u.id_usuario = h.fk_usuario
        JOIN base b ON b.id_base = h.fk_base AND b.fk_empresa = u.fk_empresa
        WHERE u.fk_empresa = ?;
    `, [idEmpresa]);
}

async function realocarFuncionario(idEmpresa, idFuncionario, idBase) {
    const conexao = database.conectar();
    try {
        await conexao.beginTransaction();
        const [funcionario] = await database.executar(`
            SELECT u.fk_base AS baseAtual
            FROM usuario u
            JOIN base b ON b.id_base = ? AND b.fk_empresa = u.fk_empresa
            JOIN cargo c ON c.id_cargo = u.fk_cargo
            WHERE u.id_usuario = ? AND u.fk_empresa = ?
              AND LOWER(TRIM(c.nome)) <> 'administrador'
            FOR UPDATE;
        `, [idBase, idFuncionario, idEmpresa], conexao);
        if (!funcionario) {
            await conexao.rollback();
            return { affectedRows: 0 };
        }

        const [historico] = await database.executar(`
            SELECT fk_base AS baseId, fim_vigencia AS fim,
                   DATE_FORMAT(GREATEST(UTC_TIMESTAMP(3),
                       DATE_ADD(COALESCE(fim_vigencia, inicio_vigencia), INTERVAL 1000 MICROSECOND)),
                       '%Y-%m-%d %H:%i:%s.%f') AS instante
            FROM historico_alocacao_base
            WHERE fk_usuario = ?
            ORDER BY inicio_vigencia DESC
            LIMIT 1 FOR UPDATE;
        `, [idFuncionario], conexao);
        if (!historico || historico.fim !== null || Number(historico.baseId) !== idBase ||
            Number(funcionario.baseAtual) !== idBase) {
            const instante = historico?.instante ?? new Date().toISOString().slice(0, 23).replace("T", " ");
            await database.executar(`
                UPDATE historico_alocacao_base SET fim_vigencia = ?
                WHERE fk_usuario = ? AND fim_vigencia IS NULL;
            `, [instante, idFuncionario], conexao);
            await database.executar(`
                INSERT INTO historico_alocacao_base (fk_usuario, fk_base, inicio_vigencia)
                VALUES (?, ?, ?);
            `, [idFuncionario, idBase, instante], conexao);
            await database.executar(`
                UPDATE usuario SET fk_base = ? WHERE id_usuario = ? AND fk_empresa = ?;
            `, [idBase, idFuncionario, idEmpresa], conexao);
        }
        await conexao.commit();
        return { affectedRows: 1 };
    } catch (erro) {
        await conexao.rollback();
        throw erro;
    } finally {
        await conexao.end();
    }
}

module.exports = { cadastrar, descadastrar, listarFuncionarios, listarHistoricoAlocacoes, realocarFuncionario };
