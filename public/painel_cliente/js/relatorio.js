(() => {
    const botao = document.getElementById("analyze");
    const feedback = document.getElementById("relatorio-feedback");
    const mensagem = document.getElementById("result");
    const download = document.getElementById("relatorio-download");
    const empresaId = Number(localStorage.getItem("FK_EMPRESA"));
    const chaveSessao = `relatorio-em-acompanhamento-${empresaId}`;

    function mostrarStatus(texto) {
        mensagem.textContent = texto;
        feedback.hidden = false;
    }

    async function acompanhar(id, limite = Date.now() + 10 * 60 * 1000) {
        botao.disabled = true;
        mostrarStatus("Gerando relatório…");

        try {
            const params = new URLSearchParams({ empresa_id: empresaId });
            const resposta = await fetch(`/relatorios/${encodeURIComponent(id)}?${params}`);

            if (resposta.ok) {
                const relatorio = await resposta.json();
                if (relatorio.status === "ERRO") {
                    mostrarStatus(relatorio.mensagem || "Falha ao gerar o relatório.");
                } else if (relatorio.url_download) {
                    download.href = relatorio.url_download;
                    download.hidden = false;
                    mostrarStatus("Relatório pronto.");
                } else {
                    mostrarStatus("O link expirou. Gere um novo relatório para baixar o PDF.");
                }
                botao.disabled = false;
                return;
            }

            if (resposta.status !== 404 && resposta.status < 500) {
                mostrarStatus("Não foi possível consultar este relatório.");
                botao.disabled = false;
                return;
            }
        } catch (erro) {
            console.error("Erro ao consultar relatório:", erro);
        }

        if (Date.now() >= limite) {
            mostrarStatus("O relatório ainda está sendo processado. Atualize a página para consultar novamente.");
            botao.disabled = false;
            return;
        }
        window.setTimeout(() => acompanhar(id, limite), 4000);
    }

    async function solicitarRelatorio() {
        if (!Number.isInteger(empresaId) || empresaId <= 0) {
            mostrarStatus("Empresa não encontrada. Faça login novamente.");
            return;
        }

        botao.disabled = true;
        download.removeAttribute("href");
        download.hidden = true;
        mostrarStatus("Solicitando relatório…");

        try {
            const resposta = await fetch("/relatorios", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    empresa_id: empresaId,
                    dias: Number(document.getElementById("period").value),
                    componente: document.getElementById("metric").value
                })
            });
            const dados = await resposta.json();
            if (!resposta.ok) {
                throw new Error(dados.erro || "Não foi possível solicitar o relatório.");
            }
            sessionStorage.setItem(chaveSessao, dados.relatorio_id);
            acompanhar(dados.relatorio_id);
        } catch (erro) {
            mostrarStatus(erro.message);
            botao.disabled = false;
        }
    }

    botao.addEventListener("click", solicitarRelatorio);

    const relatorioAnterior = sessionStorage.getItem(chaveSessao);
    if (empresaId > 0 && relatorioAnterior) {
        acompanhar(relatorioAnterior);
    }
})();
