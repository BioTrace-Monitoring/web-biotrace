let funcionarios = [];
let funcionarioSelecionadoId = null;
let chamadoSelecionadoId = null;
let mapa = null;
let marcadores = [];
let linhaTrajeto = null;
const trajetos = new Map();
const filaTrajetos = [];
let consultasTrajeto = 0;
let limites = { eficiente: 180, intermediario: 360 };
let locaisEmpresa = null;
let estadoChamados = "carregando";

function mediana(valores) {
    valores = valores.filter(Number.isFinite);
    if (!valores.length) return null;
    const ordenados = [...valores].sort((a, b) => a - b);
    const meio = Math.floor(ordenados.length / 2);
    return ordenados.length % 2
        ? ordenados[meio]
        : (ordenados[meio - 1] + ordenados[meio]) / 2;
}

function classificacao(tempo) {
    if (tempo === null) return "unavailable";
    if (tempo <= limites.eficiente) return "efficient";
    if (tempo <= limites.intermediario) return "intermediate";
    return "inefficient";
}

function rotuloClassificacao(tempo) {
    if (tempo === null) return "Sem dados";
    if (classificacao(tempo) === "efficient") return "Eficiente";
    if (classificacao(tempo) === "intermediate") return "Intermediário";
    return "Ineficiente";
}

function iniciais(nome) {
    return nome.split(/\s+/).map(parte => parte[0]).slice(0, 2).join("").toUpperCase();
}

function formatarData(dataIso) {
    return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric" })
        .format(new Date(dataIso));
}

function obterFuncionario() {
    return funcionarios.find(funcionario => funcionario.id === funcionarioSelecionadoId);
}

function obterLocal(tipo, id) {
    if (id == null) return undefined;
    return locaisEmpresa?.[tipo].find(local => String(local.id) === String(id));
}

function normalizarNomeHospital(nome) {
    return (nome ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
}

function obterLocaisTrajeto(chamado, baseAtualId) {
    const previa = Boolean(chamado && chamado.baseId == null && baseAtualId != null);
    const base = obterLocal("bases", previa ? baseAtualId : chamado?.baseId);
    const nome = normalizarNomeHospital(chamado?.nomeHospital);
    const hospitais = nome ? locaisEmpresa?.hospitais.filter(item => normalizarNomeHospital(item.nome) === nome) : [];
    const hospital = hospitais?.length === 1 ? hospitais[0] : undefined;
    return {
        base, hospital, previa,
        chave: temCoordenadas(base) && temCoordenadas(hospital) ? `${base.id}/${hospital.id}` : null
    };
}

function temCoordenadas(local) {
    return Number.isFinite(local?.latitude) && Math.abs(local.latitude) <= 90 &&
        Number.isFinite(local.longitude) && Math.abs(local.longitude) <= 180;
}

function obterTempoTotal(chamado) {
    const intervalo = (Date.parse(chamado.resolvidoEm) - Date.parse(chamado.inicioAtendimento)) / 60000;
    return Number.isFinite(intervalo) && intervalo >= 0 ? intervalo : null;
}

function obterTempos(chamado) {
    const { chave } = obterLocaisTrajeto(chamado);
    const trajeto = trajetos.get(chave);
    const deslocamento = trajeto?.rota ? trajeto.rota.duracaoSegundos / 60 : null;
    const total = obterTempoTotal(chamado);
    const noLocal = total !== null && Number.isFinite(deslocamento) && total >= deslocamento
        ? total - deslocamento : null;
    return { deslocamento, noLocal, total };
}

function resumirAtendimentos(tempos) {
    const noLocal = tempos.map(tempo => tempo.noLocal).filter(Number.isFinite);
    const totais = tempos.map(tempo => tempo.total).filter(Number.isFinite);
    const usarNoLocal = totais.length > 0 && noLocal.length === totais.length;
    const valores = usarNoLocal ? noLocal : totais;
    return {
        tempo: mediana(valores),
        quantidade: valores.length,
        comTempoTotal: totais.length,
        comTempoNoLocal: noLocal.length,
        noLocal: usarNoLocal
    };
}

function calcularMedianasDosTecnicos(temposPorTecnico, campo) {
    return temposPorTecnico.map(tempos => mediana(tempos.map(tempo => tempo[campo]))).filter(Number.isFinite);
}

function resumirEquipe(temposPorTecnico) {
    const cobertura = resumirAtendimentos(temposPorTecnico.flat());
    const campo = cobertura.noLocal ? "noLocal" : "total";
    const medianas = calcularMedianasDosTecnicos(temposPorTecnico, campo);
    return { ...cobertura, tempo: mediana(medianas), tecnicos: medianas.length };
}

function enfileirarTrajeto(chave, prioridade = false) {
    if (!chave) return;
    if (trajetos.has(chave)) {
        const indice = prioridade ? filaTrajetos.indexOf(chave) : -1;
        if (indice > 0) filaTrajetos.unshift(...filaTrajetos.splice(indice, 1));
        return;
    }
    trajetos.set(chave, {});
    if (prioridade) filaTrajetos.unshift(chave);
    else filaTrajetos.push(chave);
}

function processarTrajetos() {
    while (consultasTrajeto < 3 && filaTrajetos.length) {
        const chave = filaTrajetos.shift();
        consultasTrajeto++;
        carregarTrajeto(chave);
    }
}

async function carregarTrajeto(chave) {
    try {
        const token = localStorage.getItem("token");
        const resposta = await fetch(`/mapa/trajeto/${chave}`, {
            headers: { Accept: "application/json", Authorization: `Bearer ${token}` }
        });
        const dados = await resposta.json();
        if (!resposta.ok) throw new Error(dados.mensagem || "Trajeto indisponível.");
        trajetos.set(chave, { rota: dados });
    } catch (erro) {
        trajetos.set(chave, { erro: erro.message });
    } finally {
        consultasTrajeto--;
        renderizarPainel();
    }
}

function obterChamadosFuncionario(funcionario, meses, hospital = "") {
    const hoje = new Date();
    const limite = new Date(hoje);
    const dia = limite.getDate();
    limite.setDate(1);
    limite.setMonth(limite.getMonth() - Number(meses));
    const fimDoMes = new Date(limite.getFullYear(), limite.getMonth() + 1, 0);
    limite.setDate(Math.min(dia, fimDoMes.getDate()));

    return (funcionario?.chamados ?? [])
        .filter(chamado => {
            const data = Date.parse(chamado.resolvidoEm);
            return data >= limite.getTime() && data <= hoje.getTime() &&
                (!hospital || normalizarNomeHospital(chamado.nomeHospital) === hospital);
        })
        .sort((a, b) => Date.parse(b.resolvidoEm) - Date.parse(a.resolvidoEm));
}

function formatarMinutos(tempo) {
    return Number.isFinite(tempo) ? `${Math.round(tempo)} min` : "—";
}

function criarOpcao(tipo, titulo, descricao, tempo, selecionado, selecionar) {
    const botao = document.createElement("button");
    botao.type = "button";
    botao.classList.add(tipo, classificacao(tempo));
    botao.classList.toggle("selected", selecionado);
    botao.setAttribute("aria-pressed", selecionado);
    const nome = document.createElement("strong");
    nome.textContent = titulo;
    const detalhe = document.createElement("span");
    detalhe.textContent = descricao;
    botao.append(nome, detalhe);
    botao.addEventListener("click", selecionar);
    return botao;
}

function renderizarFuncionarios(tecnicos) {
    const lista = document.getElementById("employee-list");
    lista.replaceChildren(...tecnicos.map(({ funcionario, resumo }) =>
        criarOpcao("employee-option", `${funcionario.nome} · ${formatarMinutos(resumo.tempo)}`,
            [funcionario.cargo, resumo.noLocal ? "Tempo no local" : "Tempo total"].filter(Boolean).join(" · "),
            resumo.tempo, funcionario.id === funcionarioSelecionadoId, () => {
                funcionarioSelecionadoId = funcionario.id;
                chamadoSelecionadoId = null;
                document.getElementById("call-list").scrollTop = 0;
                renderizarPainel();
            })
    ));
    if (!tecnicos.length && estadoChamados === "pronto") {
        lista.textContent = consultasTrajeto
            ? "Calculando tempos no local…"
            : "Nenhum técnico com duração válida para estes filtros.";
    }
}

function exibirTempoClassificado(id, tempo) {
    const metrica = document.getElementById(id);
    const cores = { efficient: "green-text", intermediate: "orange-text", inefficient: "red-text" };
    metrica.textContent = formatarMinutos(tempo);
    metrica.className = `metric-value ${cores[classificacao(tempo)] || ""}`;
}

function renderizarMetricaAtendimento(id, grupo, { tempo, quantidade, comTempoTotal, comTempoNoLocal, noLocal, tecnicos }) {
    document.getElementById(`${id}-label`).textContent = quantidade && !noLocal
        ? `Mediana do tempo total ${grupo}` : `Mediana no local ${grupo}`;
    exibirTempoClassificado(id, tempo);
    const nota = document.getElementById(`${id}-note`);
    nota.textContent = quantidade
        ? (noLocal ? `${quantidade} ${quantidade === 1 ? "chamado" : "chamados"} com tempo no local` :
            `Inclui deslocamento · ${comTempoNoLocal} de ${comTempoTotal} com estimativa no local`)
        : "Sem chamados com duração válida no período";
    if (tecnicos) {
        nota.textContent = `${tecnicos} ${tecnicos === 1 ? "técnico" : "técnicos"} · ${nota.textContent}`;
    }
}

function renderizarDiferencaEquipe(temposFuncionario, temposPorTecnico, usarNoLocal) {
    const campo = usarNoLocal ? "noLocal" : "total";
    const tempoEquipe = mediana(calcularMedianasDosTecnicos(temposPorTecnico, campo));
    const tempoFuncionario = mediana(temposFuncionario.map(tempo => tempo[campo]));
    const temComparacao = tempoEquipe !== null && tempoFuncionario !== null;
    const diferenca = temComparacao ? Math.round(tempoFuncionario - tempoEquipe) : 0;
    const valor = document.getElementById("metric-difference");
    valor.textContent = temComparacao ? formatarMinutos(Math.abs(diferenca)) : "—";
    valor.className = `metric-value ${diferenca < 0 ? "green-text" : diferenca > 0 ? "red-text" : ""}`;
    let nota = "Sem dados para comparar";
    if (temComparacao) {
        const comparacao = diferenca < 0 ? "Abaixo da equipe" : diferenca > 0 ? "Acima da equipe" : "Igual à equipe";
        nota = `${comparacao} · ${usarNoLocal ? "Tempo no local" : "Tempo total"}`;
    }
    document.getElementById("metric-difference-note").textContent = nota;
}

function renderizarAtendimentoMaisDemorado(chamados, tempos, noLocal) {
    const campo = noLocal ? "noLocal" : "total";
    let maiorTempo = null;
    let maisDemorado = null;
    tempos.forEach((tempo, indice) => {
        const duracao = tempo[campo];
        if (Number.isFinite(duracao) && (maiorTempo === null || duracao > maiorTempo)) {
            maiorTempo = duracao;
            maisDemorado = chamados[indice];
        }
    });

    exibirTempoClassificado("metric-longest", maiorTempo);
    document.getElementById("metric-longest-note").textContent = maisDemorado
        ? [noLocal ? "Tempo no local" : "Tempo total", maisDemorado.id, maisDemorado.nomeHospital ?? "Hospital não informado"].join(" · ")
        : "Sem chamados com duração válida";
    const botao = document.getElementById("metric-longest-button");
    botao.disabled = !maisDemorado;
    botao.onclick = maisDemorado ? () => {
        chamadoSelecionadoId = maisDemorado.id;
        renderizarPainel();
        const selecionado = document.querySelector("#call-list .selected");
        selecionado?.focus({ preventScroll: true });
        selecionado?.scrollIntoView({ block: "nearest" });
    } : null;
}

function renderizarPainel() {
    const meses = document.getElementById("period-select").value;
    const chamadosEquipe = funcionarios.flatMap(item => obterChamadosFuncionario(item, meses));
    const hospitais = agruparHospitais(chamadosEquipe);
    const filtro = atualizarFiltroHospital(hospitais);
    const tecnicos = funcionarios.map(funcionario => {
        const chamados = obterChamadosFuncionario(funcionario, meses, filtro)
            .filter(chamado => obterTempoTotal(chamado) !== null);
        const tempos = chamados.map(chamado => {
            enfileirarTrajeto(obterLocaisTrajeto(chamado).chave);
            return obterTempos(chamado);
        });
        return { funcionario, chamados, tempos, resumo: resumirAtendimentos(tempos) };
    });
    const ordem = document.getElementById("employee-sort").value;
    const visiveis = tecnicos.filter(({ resumo }) => resumo.tempo !== null).sort((a, b) =>
        ordem === "asc" ? a.resumo.tempo - b.resumo.tempo : b.resumo.tempo - a.resumo.tempo
    );
    const selecionado = visiveis.find(({ funcionario }) => funcionario.id === funcionarioSelecionadoId) ?? visiveis[0];
    const funcionario = selecionado?.funcionario;
    const base = obterLocal("bases", funcionario?.baseId);
    if (funcionarioSelecionadoId !== (funcionario?.id ?? null)) chamadoSelecionadoId = null;
    funcionarioSelecionadoId = funcionario?.id ?? null;
    const chamados = selecionado?.chamados ?? [];
    const chamadoAtual = chamados.find(chamado => chamado.id === chamadoSelecionadoId) || chamados[0];
    chamadoSelecionadoId = chamadoAtual?.id ?? null;

    if (chamadoAtual) enfileirarTrajeto(obterLocaisTrajeto(chamadoAtual, funcionario.baseId).chave, true);
    processarTrajetos();

    const temposFuncionario = selecionado?.tempos ?? [];
    const resumoFuncionario = selecionado?.resumo ?? resumirAtendimentos([]);
    const temposPorTecnico = tecnicos.map(({ tempos }) => tempos);
    const resumoEquipe = resumirEquipe(temposPorTecnico);
    const atendimentoMediano = resumoFuncionario.tempo;

    document.getElementById("page-title").textContent = funcionario?.nome ?? "Eficiência de chamados";
    document.getElementById("profile-initials").textContent = funcionario ? iniciais(funcionario.nome) : "—";
    document.getElementById("profile-name").textContent = funcionario?.nome ?? "Nenhum funcionário selecionado";
    document.getElementById("profile-role").textContent = [funcionario?.cargo, base?.nome].filter(Boolean).join(" · ");
    document.getElementById("profile-status").textContent = rotuloClassificacao(atendimentoMediano);
    document.getElementById("profile-status").className = `status-pill ${classificacao(atendimentoMediano)}`;

    renderizarMetricaAtendimento("metric-time", "do técnico", resumoFuncionario);
    renderizarMetricaAtendimento("metric-team", "da equipe", resumoEquipe);
    renderizarDiferencaEquipe(temposFuncionario, temposPorTecnico, resumoFuncionario.noLocal && resumoEquipe.noLocal);
    renderizarAtendimentoMaisDemorado(chamados, temposFuncionario, resumoFuncionario.noLocal);
    document.getElementById("history-count").textContent = String(chamados.length);

    renderizarChamados(chamados);
    renderizarFuncionarios(visiveis);
    renderizarHospitais(hospitais, chamadosEquipe.length);
    if (locaisEmpresa) renderizarMapa(chamadoAtual, funcionario?.baseId);
}

function agruparHospitais(chamados) {
    const hospitais = new Map();
    for (const hospital of locaisEmpresa?.hospitais ?? []) {
        const chave = normalizarNomeHospital(hospital.nome);
        if (chave) hospitais.set(chave, { nome: hospital.nome, total: 0 });
    }
    for (const chamado of chamados) {
        const chave = normalizarNomeHospital(chamado.nomeHospital);
        if (!hospitais.has(chave)) {
            hospitais.set(chave, { nome: chamado.nomeHospital ?? "Hospital não informado", total: 0 });
        }
        hospitais.get(chave).total++;
    }
    return hospitais;
}

function atualizarFiltroHospital(hospitais) {
    const filtro = document.getElementById("hospital-filter");
    const selecionado = filtro.value;
    const opcoes = [...hospitais].filter(([chave]) => chave).map(([chave, hospital]) => {
        const opcao = document.createElement("option");
        opcao.value = chave;
        opcao.textContent = hospital.nome;
        return opcao;
    });
    filtro.replaceChildren(filtro.options[0], ...opcoes);
    filtro.value = hospitais.has(selecionado) ? selecionado : "";
    return filtro.value;
}

function renderizarHospitais(hospitais, total) {
    const status = document.getElementById("hospital-summary-status");
    const chamadosCarregados = estadoChamados === "pronto";
    status.textContent = chamadosCarregados
        ? `Total no período: ${total} · Sem hospital informado: ${hospitais.get("")?.total ?? 0}`
        : (estadoChamados === "erro" ? "Contagem de chamados indisponível." : "Aguardando dados de chamados.");
    if (!hospitais.size && locaisEmpresa) status.textContent += " Nenhum hospital cadastrado.";

    document.getElementById("hospital-list").replaceChildren(...[...hospitais.values()].map(hospital => {
        const item = document.createElement("li");
        const nome = document.createElement("span");
        nome.textContent = hospital.nome;
        const contagem = document.createElement("strong");
        contagem.textContent = chamadosCarregados ? String(hospital.total) : "—";
        item.append(nome, contagem);
        return item;
    }));
}

function renderizarChamados(chamados) {
    const lista = document.getElementById("call-list");
    const posicaoDaRolagem = lista.scrollTop;
    lista.replaceChildren(...chamados.map(chamado => {
        const titulo = [chamado.id, chamado.equipamento].filter(Boolean).join(" · ");
        const { noLocal, total } = obterTempos(chamado);
        const tempo = noLocal ?? total;
        const rotuloTempo = noLocal !== null ? "No local" : "Tempo total";
        const descricao = [chamado.nomeHospital ?? "Hospital não informado", formatarData(chamado.resolvidoEm),
            chamado.status, `${rotuloTempo}: ${formatarMinutos(tempo)}`].filter(Boolean).join(" · ");
        return criarOpcao("call-option", titulo, descricao, tempo,
            chamado.id === chamadoSelecionadoId, () => {
                chamadoSelecionadoId = chamado.id;
                renderizarPainel();
            });
    }));
    if (!chamados.length && obterFuncionario()) {
        lista.textContent = "Nenhum chamado com tempo total válido para os filtros selecionados.";
    }
    lista.scrollTop = posicaoDaRolagem;
}

function renderizarCriterios(valores = limites) {
    const efficientStop = `${(valores.eficiente / 720) * 100}%`;
    const attentionStop = `${(valores.intermediario / 720) * 100}%`;
    const rangeWrap = document.querySelector(".range-wrap");

    document.getElementById("criteria-summary").innerHTML =
        `<strong>Até ${valores.eficiente} min eficiente</strong>` +
        `<span>Entre ${valores.eficiente + 1} e ${valores.intermediario} min intermediário</span>` +
        `<span>Acima de ${valores.intermediario} min ineficiente</span>`;
    document.getElementById("efficient-limit").value = valores.eficiente;
    document.getElementById("attention-limit").value = valores.intermediario;
    rangeWrap.style.setProperty("--efficient-stop", efficientStop);
    rangeWrap.style.setProperty("--attention-stop", attentionStop);

    const efficientLabel = document.getElementById("efficient-range-label");
    efficientLabel.textContent = `${valores.eficiente} min`;
    efficientLabel.style.left = efficientStop;
    efficientLabel.style.transform = "translateX(-50%)";

    const attentionLabel = document.getElementById("attention-range-label");
    attentionLabel.textContent = `${valores.intermediario} min`;
    attentionLabel.style.left = attentionStop;
    attentionLabel.style.transform = "translateX(-50%)";
}

function inicializarMapa() {
    if (!window.L || mapa) return;
    mapa = L.map("map", { scrollWheelZoom: false }).setView([-23.568, -46.672], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap"
    }).addTo(mapa);
}

function criarMarcador(lat, lng, tipo, texto, titulo) {
    const marcador = L.marker([lat, lng], {
        icon: L.divIcon({
            className: "",
            html: `<div class="leaflet-location-marker ${tipo}-marker"><span>${texto}</span></div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 28]
        })
    }).addTo(mapa);
    const conteudoPopup = document.createElement("strong");
    conteudoPopup.textContent = titulo;
    marcador.bindPopup(conteudoPopup);
    marcadores.push(marcador);
}

async function carregarLocaisEmpresa() {
    try {
        const idUsuario = Number(localStorage.getItem("ID_USUARIO"));
        const token = localStorage.getItem("token");
        if (!Number.isSafeInteger(idUsuario) || idUsuario <= 0 || !token) {
            throw new Error("Faça login novamente para carregar os locais da sua empresa.");
        }

        const resposta = await fetch(`/mapa/locais/${idUsuario}`, {
            headers: { Accept: "application/json", Authorization: `Bearer ${token}` }
        });
        const dados = await resposta.json();
        if (!resposta.ok) {
            throw new Error(dados?.mensagem || dados?.erro || "Não foi possível carregar os locais da empresa.");
        }
        if (
            !Number.isSafeInteger(dados.empresaId) ||
            !Array.isArray(dados.bases) ||
            !Array.isArray(dados.hospitais)
        ) {
            throw new Error("A resposta do endpoint de locais está inválida.");
        }

        const empresaDaSessao = Number(localStorage.getItem("FK_EMPRESA"));
        if (empresaDaSessao && empresaDaSessao !== dados.empresaId) {
            throw new Error("O usuário conectado não corresponde à empresa retornada pelo banco.");
        }

        locaisEmpresa = dados;
        renderizarPainel();
    } catch (erro) {
        document.getElementById("hospital-summary-status").textContent = "Não foi possível carregar o cadastro de hospitais.";
        document.getElementById("route-summary").textContent = "Bases e hospitais indisponíveis.";
        document.getElementById("route-estimate-title").textContent = "Falha ao carregar locais";
        document.getElementById("route-status").textContent = erro.message;
    }
}

function renderizarMapa(chamado, baseAtualId) {
    inicializarMapa();
    if (!mapa) {
        document.getElementById("route-status").textContent = "Não foi possível carregar o mapa.";
        return;
    }

    marcadores.forEach(marcador => marcador.remove());
    marcadores = [];
    linhaTrajeto?.remove();
    linhaTrajeto = null;

    const { base, hospital, chave, previa } = obterLocaisTrajeto(chamado, baseAtualId);
    const trajeto = trajetos.get(chave);
    const locais = [...locaisEmpresa.bases, ...locaisEmpresa.hospitais];
    const localizacoesValidas = locais.filter(temCoordenadas);

    for (const local of localizacoesValidas) {
        criarMarcador(local.latitude, local.longitude, local.tipo,
            local.tipo === "base" ? "B" : "H", local.nome);
    }
    if (trajeto?.rota) {
        const style = { color: "#7344ae", weight: 5 };
        if (previa) style.dashArray = "8 6";
        linhaTrajeto = L.geoJSON(trajeto.rota.geometria, { style }).addTo(mapa);
        mapa.fitBounds(linhaTrajeto.getBounds(), { padding: [24, 24], maxZoom: 15 });
    } else if (chave) {
        mapa.fitBounds([[base.latitude, base.longitude], [hospital.latitude, hospital.longitude]],
            { padding: [24, 24], maxZoom: 15 });
    } else if (marcadores.length) {
        mapa.fitBounds(L.featureGroup(marcadores).getBounds(), { padding: [24, 24], maxZoom: 15 });
    } else {
        mapa.setView([-23.568, -46.672], 12);
    }

    document.getElementById("route-summary").textContent = chamado
        ? `${base?.nome ?? "Base indisponível"} → ${hospital?.nome ?? chamado.nomeHospital ?? "Hospital não informado"}`
        : `Bases e hospitais da empresa ${locaisEmpresa.empresaId}`;
    const deslocamento = trajeto?.rota ? trajeto.rota.duracaoSegundos / 60 : null;
    document.getElementById("route-estimate-title").textContent = chamado
        ? `${previa ? "Prévia pela base atual" : "Deslocamento estimado"}: ${formatarMinutos(deslocamento)}`
        : `${localizacoesValidas.length} locais com coordenadas`;
    let status = locais.length > localizacoesValidas.length ? "Alguns locais estão sem coordenadas." : "";
    if (chamado && !base) status = "Não foi encontrada uma base para o responsável. Confira se há uma alocação registrada na data do atendimento.";
    else if (chamado && !hospital) status = "O hospital do chamado precisa corresponder a um hospital cadastrado.";
    else if (chamado && !chave) status = "Faltam coordenadas para a base ou o hospital deste chamado.";
    if (trajeto && !trajeto.rota) status = trajeto.erro ?? "Calculando trajeto viário…";
    if (previa && base) {
        status = ["Base histórica indisponível. A prévia usa a base atual e fica fora dos indicadores.", status]
            .filter(Boolean).join(" ");
    }
    document.getElementById("route-status").textContent = status;
}

async function requisitarCriterios(criterios) {
    const empresa = Number(localStorage.getItem("FK_EMPRESA"));
    const token = localStorage.getItem("token");
    if (!Number.isSafeInteger(empresa) || empresa <= 0 || !token) {
        throw new Error("Faça login para acessar os critérios.");
    }

    const headers = { Accept: "application/json", Authorization: `Bearer ${token}` };
    if (criterios) headers["Content-Type"] = "application/json";
    const resposta = await fetch(`/chamados/${empresa}/criterios`, {
        method: criterios ? "PUT" : "GET",
        headers,
        cache: "no-store",
        body: criterios ? JSON.stringify(criterios) : undefined
    });
    const dados = await resposta.json().catch(() => null);
    if (!resposta.ok || !Number.isInteger(dados?.eficiente) || !Number.isInteger(dados?.intermediario)) {
        throw new Error(dados?.mensagem || "Não foi possível acessar os critérios de eficiência.");
    }
    return dados;
}

function configurarCriterios() {
    const editButton = document.getElementById("edit-criteria");
    const saveButton = document.getElementById("save-criteria");
    const eficiente = document.getElementById("efficient-limit");
    const intermediario = document.getElementById("attention-limit");
    const status = document.getElementById("save-message");

    requisitarCriterios().then(dados => {
        limites = dados;
        renderizarCriterios();
        renderizarPainel();
        editButton.disabled = false;
    }).catch(erro => {
        status.classList.add("erro");
        status.textContent = erro.message;
    });

    const atualizarRascunho = (limiteAlterado) => {
        let eficienteRascunho = Number(eficiente.value);
        let intermediarioRascunho = Number(intermediario.value);

        if (limiteAlterado === "efficient") {
            eficienteRascunho = Math.max(60, Math.min(719, eficienteRascunho));
            if (eficienteRascunho >= intermediarioRascunho) {
                intermediarioRascunho = eficienteRascunho + 1;
            }
        } else {
            intermediarioRascunho = Math.max(61, Math.min(720, intermediarioRascunho));
            if (intermediarioRascunho <= eficienteRascunho) {
                eficienteRascunho = intermediarioRascunho - 1;
            }
        }

        eficiente.value = String(eficienteRascunho);
        intermediario.value = String(intermediarioRascunho);
        renderizarCriterios({
            eficiente: eficienteRascunho,
            intermediario: intermediarioRascunho
        });
    };

    editButton.addEventListener("click", () => {
        status.classList.remove("erro");
        status.textContent = "";
        eficiente.disabled = false;
        intermediario.disabled = false;
        editButton.hidden = true;
        saveButton.hidden = false;
    });

    eficiente.addEventListener("input", () => atualizarRascunho("efficient"));
    intermediario.addEventListener("input", () => atualizarRascunho("intermediate"));

    saveButton.addEventListener("click", async () => {
        const novosLimites = { eficiente: Number(eficiente.value), intermediario: Number(intermediario.value) };
        saveButton.disabled = true;
        eficiente.disabled = true;
        intermediario.disabled = true;
        status.classList.remove("erro");
        status.textContent = "Salvando critérios…";
        try {
            limites = await requisitarCriterios(novosLimites);
            renderizarCriterios();
            renderizarPainel();
            editButton.hidden = false;
            saveButton.hidden = true;
            status.textContent = "Critérios salvos.";
        } catch (erro) {
            status.classList.add("erro");
            status.textContent = erro.message;
            eficiente.disabled = false;
            intermediario.disabled = false;
        } finally {
            saveButton.disabled = false;
        }
    });
}

async function consultarChamadosEmpresa(manual = false) {
    const botao = document.getElementById("refresh-jira");
    if (botao.disabled) return;
    const status = document.getElementById("chamados-api-status");
    const idEmpresa = Number(localStorage.getItem("FK_EMPRESA"));
    const token = localStorage.getItem("token");
    if (!Number.isSafeInteger(idEmpresa) || idEmpresa <= 0 || !token) {
        status.textContent = "Faça login para consultar os chamados da empresa.";
        estadoChamados = "erro";
        renderizarHospitais(agruparHospitais([]), 0);
        return;
    }

    botao.disabled = true;
    status.textContent = "Consultando o Jira…";
    try {
        const resposta = await fetch(`/chamados/${idEmpresa}`, {
            headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
            cache: "no-store"
        });
        const dados = await resposta.json();
        if (!resposta.ok) {
            throw new Error(dados?.mensagem || dados?.erro || "Não foi possível consultar os chamados.");
        }
        if (dados?.empresaId !== idEmpresa || !Array.isArray(dados.funcionarios)) {
            throw new Error("A resposta de chamados da empresa está inválida.");
        }
        funcionarios = dados.funcionarios;
        estadoChamados = "pronto";
        renderizarPainel();
        status.textContent = funcionarios.length
            ? (manual ? "Chamados atualizados." : "")
            : "Nenhum funcionário recebido para esta empresa.";
    } catch (erro) {
        if (estadoChamados === "pronto") {
            status.textContent = `${erro.message} Os dados anteriores continuam visíveis.`;
        } else {
            status.textContent = erro.message;
            estadoChamados = "erro";
            renderizarHospitais(agruparHospitais([]), 0);
        }
    } finally {
        botao.disabled = false;
    }
}

document.addEventListener("DOMContentLoaded", () => {
    configurarCriterios();
    renderizarCriterios();
    document.getElementById("period-select").addEventListener("change", renderizarPainel);
    document.getElementById("hospital-filter").addEventListener("change", renderizarPainel);
    document.getElementById("employee-sort").addEventListener("change", renderizarPainel);
    document.getElementById("refresh-jira").addEventListener("click", () => consultarChamadosEmpresa(true));
    renderizarPainel();
    carregarLocaisEmpresa();
    consultarChamadosEmpresa();
});
