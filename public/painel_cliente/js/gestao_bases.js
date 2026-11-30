const cadastro = document.getElementById("cadastrar-base");
const realocacao = document.getElementById("realocar-funcionarios");
const formulario = cadastro || realocacao;
const botaoSalvar = formulario.querySelector("button[type=submit]");
const statusFormulario = document.getElementById("form-status");
const statusMapa = document.getElementById("mapa-status");
const empresa = Number(localStorage.getItem("FK_EMPRESA"));
const usuario = Number(localStorage.getItem("ID_USUARIO"));
const token = localStorage.getItem("token");

let bases = [];
let hospitais = [];
let funcionarios = [];
let basesCarregadas = false;
let funcionariosCarregados = false;
let mapa;
let marcadores;
let salvando = false;

async function requisitar(url, metodo = "GET", dados) {
    const headers = { Accept: "application/json", Authorization: `Bearer ${token}` };
    if (dados) headers["Content-Type"] = "application/json";
    const resposta = await fetch(url, { method: metodo, headers, body: JSON.stringify(dados) });
    const resultado = await resposta.json().catch(() => null);
    if (!resposta.ok || resultado === null) {
        throw new Error(resultado?.mensagem || resultado?.erro || "Não foi possível concluir a operação.");
    }
    return resultado;
}

function mostrarStatus(elemento, mensagem, erro = false) {
    elemento.textContent = mensagem;
    elemento.classList.toggle("base-erro", erro);
}

function inicializarMapa() {
    if (!window.L) return;
    mapa = L.map("mapa-bases", { scrollWheelZoom: false }).setView([-23.568, -46.672], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap"
    }).addTo(mapa);
    marcadores = L.featureGroup().addTo(mapa);
}

function renderizarMapa() {
    if (!mapa) {
        mostrarStatus(statusMapa, "Não foi possível carregar o mapa.", true);
        return;
    }
    marcadores.clearLayers();
    const selecionada = realocacao?.elements.baseId.value;
    const locais = [...bases, ...hospitais];
    for (const local of locais) {
        if (!Number.isFinite(local.latitude) || Math.abs(local.latitude) > 90 ||
            !Number.isFinite(local.longitude) || Math.abs(local.longitude) > 180) continue;

        const ehBase = local.tipo === "base";
        const tipo = ehBase ? "base" : "hospital";
        const icon = L.divIcon({
            className: "",
            html: `<div class="leaflet-location-marker ${tipo}-marker"><span>${ehBase ? "B" : "H"}</span></div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 28]
        });
        const popup = document.createElement("span");
        popup.textContent = local.nome;
        const marcador = L.marker([local.latitude, local.longitude], { icon }).bindPopup(popup).addTo(marcadores);
        if (ehBase && String(local.id) === selecionada) marcador.openPopup();
    }

    const quantidade = marcadores.getLayers().length;
    if (quantidade) mapa.fitBounds(marcadores.getBounds(), { padding: [24, 24], maxZoom: 15 });
    if (realocacao) {
        mostrarStatus(statusMapa, locais.length
            ? (quantidade < locais.length ? "Alguns endereços estão sem coordenadas." : "")
            : "Nenhuma base ou hospital cadastrado.");
        return;
    }
    mostrarStatus(statusMapa, locais.length
        ? `${quantidade} de ${locais.length} bases no mapa.${quantidade < locais.length ? " Alguns endereços estão sem coordenadas." : ""}`
        : "Nenhuma base cadastrada para esta empresa.");
}

function renderizarBasesCadastradas() {
    const lista = document.getElementById("lista-bases");
    const itens = bases.map(base => {
        const item = document.createElement("li");
        const detalhes = document.createElement("div");
        detalhes.className = "base-detalhes";
        const nome = document.createElement("strong");
        const endereco = document.createElement("span");
        const botao = document.createElement("button");
        botao.type = "button";
        botao.className = "base-remover";
        botao.textContent = "Descadastrar";
        botao.setAttribute("aria-label", `Descadastrar ${base.nome}`);
        botao.addEventListener("click", () => descadastrarBase(base, botao));
        nome.textContent = base.nome;
        endereco.textContent = `CEP ${base.cep} · Nº ${base.numero}`;
        detalhes.append(nome, endereco);
        item.append(detalhes, botao);
        return item;
    });
    lista.replaceChildren(...itens);
    if (!itens.length) lista.textContent = "Nenhuma base cadastrada.";
}

async function descadastrarBase(base, botao) {
    if (salvando || !window.confirm(`Descadastrar a base "${base.nome}"? Ela será excluída do cadastro.`)) return;

    const status = document.getElementById("lista-bases-status");
    salvando = true;
    botao.disabled = true;
    botaoSalvar.disabled = true;
    mostrarStatus(status, "Descadastrando base…");
    try {
        await requisitar(`/bases/${empresa}/${base.id}`, "DELETE");
        bases = bases.filter(item => item.id !== base.id);
        renderizarBasesCadastradas();
        renderizarMapa();
        mostrarStatus(status, `${base.nome} descadastrada.`);
    } catch (erro) {
        mostrarStatus(status, erro.message, true);
    } finally {
        salvando = false;
        botao.disabled = false;
        botaoSalvar.disabled = false;
    }
}

function funcionarioSelecionado() {
    return funcionarios.find(funcionario => String(funcionario.id) === realocacao.elements.funcionario.value);
}

function atualizarRealocacao() {
    const funcionario = funcionarioSelecionado();
    const destino = realocacao.elements.baseId;
    const valorAnterior = destino.value;
    document.getElementById("base-atual").textContent = funcionario
        ? `Base atual: ${funcionario.baseNome ?? "Sem base"}` : "";

    const destinos = bases.filter(base => String(base.id) !== String(funcionario?.baseId));
    destino.replaceChildren(new Option("Selecione uma base", ""), ...destinos.map(base => new Option(base.nome, base.id)));
    destino.value = destinos.some(base => String(base.id) === valorAnterior) ? valorAnterior : "";
    destino.disabled = salvando || !funcionario || !destinos.length;
    realocacao.elements.funcionario.disabled = salvando || !funcionarios.length;
    botaoSalvar.disabled = salvando || !funcionario || !destino.value;
}

async function carregarBases() {
    mostrarStatus(statusMapa, realocacao ? "Carregando locais da empresa…" : "Carregando bases da empresa…");
    try {
        const resultado = await requisitar(`/mapa/locais/${usuario}${cadastro ? "?tipo=base" : ""}`);
        if (resultado.empresaId !== empresa || !Array.isArray(resultado.bases) ||
            (realocacao && !Array.isArray(resultado.hospitais))) {
            throw new Error("Resposta de locais incompatível com a empresa da sessão.");
        }
        bases = resultado.bases;
        hospitais = realocacao ? resultado.hospitais : [];
        basesCarregadas = true;
        if (cadastro) renderizarBasesCadastradas();
        else {
            atualizarRealocacao();
            renderizarResumoBases();
        }
        renderizarMapa();
    } catch (erro) {
        mostrarStatus(statusMapa, erro.message, true);
        if (realocacao) mostrarStatus(document.getElementById("resumo-bases-status"), "Não foi possível carregar as bases.", true);
    }
}

async function carregarFuncionarios() {
    try {
        funcionarios = await requisitar(`/bases/${empresa}/funcionarios`);
        funcionariosCarregados = true;
        const seletor = realocacao.elements.funcionario;
        seletor.replaceChildren(new Option(funcionarios.length ? "Selecione um funcionário" : "Nenhum funcionário encontrado", ""),
            ...funcionarios.map(funcionario => new Option(`${funcionario.nome} · ${funcionario.cargo}`, funcionario.id)));
        atualizarRealocacao();
        renderizarFuncionariosAlocados();
        renderizarResumoBases();
    } catch (erro) {
        mostrarStatus(statusFormulario, erro.message, true);
        mostrarStatus(document.getElementById("status-funcionarios-alocados"), erro.message, true);
        mostrarStatus(document.getElementById("resumo-bases-status"), "Não foi possível carregar as alocações.", true);
    }
}

function renderizarFuncionariosAlocados() {
    const lista = document.getElementById("lista-funcionarios-alocados");
    const status = document.getElementById("status-funcionarios-alocados");
    lista.replaceChildren(...funcionarios.map(funcionario => {
        const item = document.createElement("li");
        const nome = document.createElement("strong");
        const base = document.createElement("span");
        nome.textContent = funcionario.nome;
        base.textContent = funcionario.baseNome ?? "Sem base";
        item.append(nome, base);
        return item;
    }));
    mostrarStatus(status, funcionarios.length ? "" : "Nenhum funcionário disponível para realocação.");
}

function renderizarResumoBases() {
    if (!basesCarregadas || !funcionariosCarregados) return;

    const totais = new Map();
    for (const funcionario of funcionarios) {
        if (funcionario.baseId == null) continue;
        const id = String(funcionario.baseId);
        totais.set(id, (totais.get(id) ?? 0) + 1);
    }

    const lista = document.getElementById("resumo-bases-lista");
    lista.replaceChildren(...bases.map(base => {
        const item = document.createElement("li");
        const nome = document.createElement("strong");
        const contagem = document.createElement("span");
        const total = totais.get(String(base.id)) ?? 0;
        nome.textContent = base.nome;
        contagem.textContent = `${total} ${total === 1 ? "funcionário" : "funcionários"}`;
        item.append(nome, contagem);
        return item;
    }));
    mostrarStatus(document.getElementById("resumo-bases-status"), bases.length ? "" : "Nenhuma base cadastrada.");
}

async function salvarCadastro() {
    const dados = Object.fromEntries(new FormData(cadastro));
    const base = await requisitar(`/bases/${empresa}`, "POST", dados);
    cadastro.reset();
    bases.push(base);
    renderizarBasesCadastradas();
    mostrarStatus(statusFormulario, `${base.nome} cadastrada com sucesso.`);
    await carregarBases();
}

async function salvarRealocacao() {
    const funcionario = funcionarioSelecionado();
    const base = bases.find(item => String(item.id) === realocacao.elements.baseId.value);
    await requisitar(`/bases/${empresa}/funcionarios/${funcionario.id}`, "PATCH", { baseId: base.id });
    funcionario.baseId = base.id;
    funcionario.baseNome = base.nome;
    renderizarFuncionariosAlocados();
    renderizarResumoBases();
    mostrarStatus(statusFormulario, `${funcionario.nome} foi realocado para ${base.nome}.`);
}

inicializarMapa();

if ([empresa, usuario].every(id => Number.isSafeInteger(id) && id > 0) && token) {
    formulario.addEventListener("submit", async evento => {
        evento.preventDefault();
        if (salvando || botaoSalvar.disabled) return;
        salvando = true;
        botaoSalvar.disabled = true;
        if (realocacao) atualizarRealocacao();
        mostrarStatus(statusFormulario, "Salvando…");
        try {
            if (cadastro) await salvarCadastro();
            else await salvarRealocacao();
        } catch (erro) {
            mostrarStatus(statusFormulario, erro.message, true);
        } finally {
            salvando = false;
            if (cadastro) botaoSalvar.disabled = false;
            else atualizarRealocacao();
        }
    });

    const consultaBases = carregarBases();
    if (cadastro) consultaBases.then(() => { botaoSalvar.disabled = false; });
    else {
        realocacao.addEventListener("change", () => {
            atualizarRealocacao();
            if (mapa) renderizarMapa();
        });
        carregarFuncionarios();
    }
} else {
    mostrarStatus(statusFormulario, "Faça login para gerenciar as bases da empresa.", true);
    if (realocacao) {
        mostrarStatus(document.getElementById("status-funcionarios-alocados"), "Faça login para ver a lista.", true);
        mostrarStatus(document.getElementById("resumo-bases-status"), "Faça login para ver as alocações.", true);
    }
    if (mapa) mostrarStatus(statusMapa, "Entre na sua conta para ver as bases no mapa.");
    else mostrarStatus(statusMapa, "Não foi possível carregar o mapa.", true);
}
