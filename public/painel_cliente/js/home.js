const botaoCaptura = document.getElementById('baixarCaptura');
const statusCaptura = document.getElementById('statusCaptura');

async function baixarScriptCaptura() {
    if (!obterUsuarioLogado()) {
        window.location.replace('../login.html');
        return;
    }

    botaoCaptura.disabled = true;
    statusCaptura.textContent = 'Preparando o download…';
    try {
        const resposta = await fetch('/equipamento/captura/download', {
            headers: { Authorization: 'Bearer ' + localStorage.getItem('token') }
        });
        if (!resposta.ok) {
            const { erro } = await resposta.json();
            throw new Error(erro);
        }

        const url = URL.createObjectURL(await resposta.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = 'captura.py';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        statusCaptura.textContent = 'Download iniciado.';
    } catch (erro) {
        statusCaptura.textContent = 'Não foi possível baixar o script. ' + erro.message;
    } finally {
        botaoCaptura.disabled = false;
    }
}

if (obterUsuarioLogado()) {
    botaoCaptura.addEventListener('click', baixarScriptCaptura);
} else {
    window.location.replace('../login.html');
}
