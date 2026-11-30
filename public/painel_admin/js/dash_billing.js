
const $ = id => document.getElementById(id);

let data = [];
let services = [];
let metadata = {};

const EPSILON = 0.005;

// ======================================================
// FORMATAÇÃO
// ======================================================

const money = n => {
    if (Math.abs(n) < EPSILON) n = 0;

    return 'US$ ' + n.toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
};

const sum = rows => rows.reduce(
    (total, row) => total + row.cost, 0
);

const monthName = m => {
    return new Date(m + '-02T12:00:00')
        .toLocaleDateString('pt-BR', {
            month: 'long',
            year: 'numeric'
        });
};

function obterMesAtual() {
    const hoje = new Date();

    return hoje.getFullYear() + '-' +
        String(hoje.getMonth() + 1).padStart(2, '0');
}

// Simplificação dos nomes dos serviços AWS

function nomeServico(service) {

    const nomes = {
        'Amazon Elastic Compute Cloud - Compute': 'Amazon EC2',
        'Amazon Virtual Private Cloud': 'Amazon VPC',
        'Amazon Relational Database Service': 'Amazon RDS',
        'Amazon Simple Storage Service': 'Amazon S3',
        'Amazon Simple Notification Service': 'Amazon SNS',
        'Amazon Simple Queue Service': 'Amazon SQS',
        'AmazonCloudWatch': 'Amazon CloudWatch',
        'AWS Key Management Service': 'AWS KMS',
        'EC2 - Other': 'EC2 - Outros recursos'
    };

    return nomes[service] || service;
}

// ======================================================
// CARREGAMENTO DOS DADOS
// ======================================================

async function carregarDados() {

    try {

        $('billingStatus').textContent =
            '● Carregando dados da AWS...';

        $('period').disabled = true;

        const resposta = await fetch('/billing/custos', {
            cache: 'no-store'
        });

        if (resposta.status === 401) {
            window.location.replace('../login.html');
            return;
        }
        if (!resposta.ok) {
            const erro = await resposta.json().catch(() => null);
            throw new Error(erro?.erro || `Erro HTTP: ${resposta.status}`);
        }

        const resultado = await resposta.json();

        if (!Array.isArray(resultado.data)) {
            throw new Error('Formato de dados inválido.');
        }

        if (resultado.metric !== 'PublicOnDemandCost') {
            throw new Error('Métrica financeira inesperada.');
        }

        metadata = resultado;

        data = resultado.data.map(row => ({
            month: row.month,
            day: Number(row.day),
            service: row.service,
            cost: Number(row.cost),
            actualCost: row.actualCost == null
                ? null
                : Number(row.actualCost)
        }));

        const dadosInvalidos = data.some(row =>
            !Number.isFinite(row.cost) ||
            !Number.isInteger(row.day) ||
            row.day < 1 ||
            row.day > 31 ||
            typeof row.service !== 'string' ||
            !/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month)
        );

        if (dadosInvalidos) {
            throw new Error('Registros financeiros inválidos.');
        }

        services = [...new Set(
            data.map(row => row.service)
        )];

        if (!data.length) {

            $('billingStatus').textContent =
                '● Nenhum dado disponível';

            return;
        }

        preencherPeriodos();

        const atualizacao = new Date(
            resultado.updatedAt
        ).toLocaleString('pt-BR');

        $('billingStatus').textContent =
            '● Custos de referência AWS';

        $('billingSource').textContent =
            `Fonte: AWS Cost Explorer · ` +
            `Métrica: ${resultado.metric} · ` +
            `Moeda: USD · ` +
            `Escopo: conta AWS · ` +
            `Última coleta: ${atualizacao}`;

        $('period').disabled = false;
        render();
        configurarBotaoAtualizacao();

    } catch (erro) {

        console.error('Erro ao carregar Billing:', erro);

        $('billingStatus').textContent =
            '● Falha ao carregar dados';

        $('billingSource').textContent =
            'Não foi possível consultar os custos da AWS.';
    }
}

// ======================================================
// FILTRO DE PERÍODOS
// ======================================================

function preencherPeriodos() {

    const months = [...new Set(
        data.map(row => row.month)
    )].sort().reverse();

    const hoje = new Date();

    $('period').innerHTML = '';

    months.forEach(month => {

        const [ano, mes] = month.split('-').map(Number);

        const diferenca =
            (hoje.getFullYear() - ano) * 12 +
            (hoje.getMonth() + 1 - mes);

        let label;

        if (diferenca === 0) {
            label = 'Mês atual';

        } else if (diferenca === 1) {
            label = 'Mês anterior';

        } else if (diferenca > 1) {
            label = `${diferenca} meses atrás`;

        } else {
            label = 'Período futuro';
        }

        const option = document.createElement('option');

        option.value = month;

        option.textContent =
            `${label} — ${monthName(month)}`;

        $('period').appendChild(option);
    });
}

// ======================================================
// REGRESSÃO LINEAR
// ======================================================

function regression(values) {

    const n = values.length;

    const mx = (n + 1) / 2;

    const my = values.reduce(
        (a, b) => a + b, 0
    ) / n;

    let num = 0;
    let den = 0;

    values.forEach((y, i) => {

        num += (i + 1 - mx) * (y - my);

        den += (i + 1 - mx) ** 2;
    });

    const a = den ? num / den : 0;

    const b = my - a * mx;

    return { a, b };
}

// ======================================================
// RENDERIZAÇÃO DOS INDICADORES
// ======================================================

function render() {

    const m = $('period').value;

    const rows = data.filter(row => row.month === m);

    if (!rows.length) return;

    const [year, month] = m.split('-').map(Number);

    const days = new Date(year, month, 0).getDate();

    const first = Math.min(...rows.map(row => row.day));

    const last = Math.max(...rows.map(row => row.day));

    const observedDays = new Set(
        rows.map(row => row.day)
    );

    const completeHistory = Array.from(
        { length: last },
        (_, i) => i + 1
    ).every(day => observedDays.has(day));

    const monthLabel = String(month).padStart(2, '0');

    const mesAtual = obterMesAtual();

    const mesEncerrado = m < mesAtual;

    const mesCompleto =
        completeHistory && last === days;

    // --------------------------------------------------
    // Custo acumulado
    // --------------------------------------------------

    const current = sum(rows);

    // --------------------------------------------------
    // Período anterior
    // --------------------------------------------------

    const prevDate = new Date(year, month - 2, 1);

    const prevKey =
        prevDate.getFullYear() + '-' +
        String(prevDate.getMonth() + 1).padStart(2, '0');

    const prevRows = data.filter(
        row => row.month === prevKey
    );

    const prevDays = new Date(
        year, month - 1, 0
    ).getDate();

    const comparable = Math.min(last, prevDays);

    const previousObserved = new Set(
        prevRows.map(row => row.day)
    );

    const hasComparison = Array.from(
        { length: comparable },
        (_, i) => i + 1
    ).every(day =>
        previousObserved.has(day) &&
        observedDays.has(day)
    );

    const prev = sum(
        prevRows.filter(row => row.day <= comparable)
    );

    const compareCurrent = sum(
        rows.filter(row => row.day <= comparable)
    );

    const change =
        hasComparison && prev >= EPSILON
            ? (compareCurrent - prev) / prev * 100
            : null;

    // --------------------------------------------------
    // Histórico acumulado
    // --------------------------------------------------

    let running = 0;

    const history = Array.from(
        { length: last },
        (_, i) => {

            const day = i + 1;

            if (!observedDays.has(day)) {
                return null;
            }

            running += sum(
                rows.filter(row => row.day === day)
            );

            return running;
        }
    );

    // --------------------------------------------------
    // Previsão de fechamento
    // --------------------------------------------------

    let prediction = null;

    if (mesCompleto) {

        prediction = current;

    } else if (
        m === mesAtual &&
        completeHistory &&
        last >= 2
    ) {

        const { a } = regression(history);

        const remainingDays = days - last;

        const dailyGrowth = Math.max(0, a);

        prediction =
            current + dailyGrowth * remainingDays;
    }

    // Identificar dados sujeitos a ajustes da AWS

    const estimated = (metadata.estimatedDays || [])
        .some(date => date.startsWith(m + '-'));

    // --------------------------------------------------
    // Primeiro card: custo acumulado
    // --------------------------------------------------

    $('total').textContent = money(current);

    let rangeText = `Até ${last}/${monthLabel}`;

    if (!completeHistory) {

        rangeText += ' · Cobertura parcial';

    }

    if (estimated) {

        rangeText += ' · Dados estimados pela AWS';
    }

    $('range').textContent = rangeText;

    // --------------------------------------------------
    // Segundo card: período anterior
    // --------------------------------------------------

    $('previous').textContent =
        hasComparison ? money(prev) : '—';

    if (!hasComparison) {

        $('variation').textContent =
            'Sem período comparável';

    } else if (change === null) {

        $('variation').textContent =
            'Base zerada ou negativa';

    } else {

        $('variation').textContent =
            `${change >= 0 ? '+' : ''}` +
            `${change.toFixed(1).replace('.', ',')}%` +
            ` vs. dias 1–${comparable}`;
    }

    $('variation').className =
        change === null || change === 0
            ? ''
            : change > 0
                ? 'up'
                : 'down';

    // --------------------------------------------------
    // Terceiro card: previsão ou fechamento
    // --------------------------------------------------

    let forecastTitle;
    let forecastValue;
    let forecastDescription;

    if (mesEncerrado || mesCompleto) {

        if (mesCompleto) {

            forecastTitle = 'Custo de fechamento';

            forecastValue = money(current);

            forecastDescription = estimated
                ? 'Valor sujeito a ajustes da AWS'
                : 'Histórico completo do mês';

        } else {

            forecastTitle = 'Fechamento parcial';

            forecastValue = money(current);

            forecastDescription = 'Histórico incompleto';
        }

    } else {

        forecastTitle = 'Previsão de fechamento';

        forecastValue =
            prediction === null
                ? '—'
                : money(prediction);

        forecastDescription =
            prediction === null
                ? 'Histórico insuficiente ou incompleto'
                : `Estimativa para ${days}/${monthLabel}`;
    }

    // Verificar se o ID existe no HTML

    if ($('forecastTitle')) {

        $('forecastTitle').textContent = forecastTitle;
    }

    $('forecast').textContent = forecastValue;

    $('forecastDate').textContent = forecastDescription;

    // --------------------------------------------------
    // Renderizar os gráficos
    // --------------------------------------------------

    renderServices(rows, current);

    renderChart(
        history,
        current,
        prediction,
        last,
        days,
        month
    );

    // --------------------------------------------------
    // Explicação abaixo do gráfico
    // --------------------------------------------------

    if (!completeHistory) {

        $('model').textContent =
            `ⓘ Histórico incompleto. ` +
            `Registros disponíveis entre ` +
            `${first}/${monthLabel} e ${last}/${monthLabel}. ` +
            `Não são estimados valores para dias ausentes.`;

    } else if (mesCompleto) {

        $('model').textContent =
            'ⓘ Histórico completo do mês.' +
            (estimated
                ? ' Valores sujeitos a ajustes da AWS.'
                : '');

    } else if (mesEncerrado) {

        $('model').textContent =
            'ⓘ Mês encerrado com coleta parcial.';

    } else if (prediction === null) {

        $('model').textContent =
            'ⓘ Histórico insuficiente para realizar a previsão.';

    } else {

        $('model').textContent =
            'ⓘ Projeção por regressão linear a partir do ' +
            'último custo acumulado. Não representa ' +
            'uma cobrança efetiva.';
    }
}

// ======================================================
// DISTRIBUIÇÃO DE CUSTOS POR SERVIÇO
// ======================================================

function renderServices(rows, current) {

    const allRanked = services.map(service => ({

        service,

        cost: sum(
            rows.filter(row => row.service === service)
        )

    }))
        .filter(row => row.cost !== 0)
        .sort((a, b) => b.cost - a.cost);

    // Selecionar os cinco serviços com maior custo positivo
    const ranked = allRanked
        .filter(row => row.cost > 0)
        .slice(0, 5);

    // Identificar os serviços restantes
    const remaining = allRanked.filter(
        row => !ranked.includes(row)
    );

    // Agrupar os demais custos positivos
    const otherCost = sum(
        remaining.filter(row => row.cost > 0)
    );

    if (otherCost > 0) {
        ranked.push({
            service: 'Outros serviços',
            cost: otherCost
        });
    }

    // Preservar eventuais valores negativos
    const negativeCost = sum(
        remaining.filter(row => row.cost < 0)
    );

    if (negativeCost < 0) {
        ranked.push({
            service: 'Ajustes negativos',
            cost: negativeCost
        });
    }

    $('serviceTotal').textContent = money(current);

    $('bars').innerHTML = '';

    if (!ranked.length) {

        $('bars').textContent =
            'Nenhum custo diferente de zero neste período.';

        $('largest').textContent =
            'ⓘ Nenhum serviço apresentou custo no período.';

        return;
    }

    const maxCost = Math.max(
        ...ranked.map(row => Math.abs(row.cost))
    );

    const positiveTotal = sum(
        ranked.filter(row => row.cost > 0)
    );

    const hasNegative = ranked.some(
        row => row.cost < 0
    );

    ranked.forEach(row => {

        const width =
            Math.abs(row.cost) / maxCost * 100;

        const percent =
            row.cost > 0 && positiveTotal > 0
                ? row.cost / positiveTotal * 100
                : null;

        const barrow = document.createElement('div');

        barrow.className = 'barrow';

        const name = document.createElement('b');

        name.textContent = nomeServico(row.service);

        name.title = row.service;

        const track = document.createElement('div');

        track.className = 'track';

        const fill = document.createElement('div');

        fill.className = 'fill';

        fill.style.width = `${width}%`;

        if (row.cost < 0) {
            fill.style.background = '#16a34a';
        }

        track.appendChild(fill);

        const amount = document.createElement('span');

        amount.className = 'amount';

        if (Math.abs(row.cost) < 0.01) {

            amount.textContent =
                row.cost < 0
                    ? '− US$ < 0,01'
                    : 'US$ < 0,01';

        } else {

            amount.textContent = money(row.cost);
        }

        const percentage = document.createElement('span');

        percentage.className = 'percent';

        if (percent === null) {

            percentage.textContent = '—';

        } else if (percent < 0.1) {

            percentage.textContent = '< 0,1%';

        } else {

            percentage.textContent =
                percent.toFixed(1).replace('.', ',') + '%';
        }

        barrow.append(
            name,
            track,
            amount,
            percentage
        );

        $('bars').appendChild(barrow);
    });

    const largest = allRanked.find(row => row.cost > 0);

    if (largest && positiveTotal > 0) {

        const percent =
            largest.cost / positiveTotal * 100;

        $('largest').textContent =
            `ⓘ ${nomeServico(largest.service)} representa ` +
            `${percent.toFixed(1).replace('.', ',')}% ` +
            `dos custos positivos do período.` +
            (hasNegative
                ? ' Barras verdes indicam valores negativos.'
                : '');

    } else {

        $('largest').textContent =
            'ⓘ Não há custos positivos no período.' +
            (hasNegative
                ? ' Barras verdes indicam valores negativos.'
                : '');
    }
}

// ======================================================
// GRÁFICO DE EVOLUÇÃO E PREVISÃO
// ======================================================

function renderChart(
    history,
    current,
    prediction,
    last,
    days,
    month
) {

    const W = 900;
    const H = 210;

    const L = 65;
    const R = 30;
    const T = 25;
    const B = 28;

    const values = [
        0,
        ...history.filter(v => v !== null)
    ];

    if (prediction !== null) {
        values.push(prediction);
    }

    let min = Math.min(...values);

    let max = Math.max(...values);

    if (max === min) {
        max = min + 1;
    }

    const margin = (max - min) * 0.1;

    max += margin;

    if (min < 0) {
        min -= margin;
    }

    const x = day =>
        L + (day - 1) / (days - 1) * (W - L - R);

    const y = value =>
        H - B -
        (value - min) / (max - min) * (H - B - T);

    let svg = `
        <svg
            viewBox="0 0 ${W} ${H}"
            role="img"
            aria-label="Histórico e previsão de custos de referência"
        >
    `;

    // Linhas horizontais e eixo de valores

    for (let i = 0; i <= 5; i++) {

        const value =
            min + (max - min) * i / 5;

        svg += `
            <line
                x1="${L}"
                x2="${W - R}"
                y1="${y(value)}"
                y2="${y(value)}"
                stroke="#e7e9f3"
            />

            <text
                x="${L - 9}"
                y="${y(value) + 4}"
                text-anchor="end"
                fill="#68748a"
                font-size="11"
            >
                $${value.toFixed(2)}
            </text>
        `;
    }

    // Datas do eixo horizontal

    for (const day of [1, 5, 10, 15, 20, 25, days]) {

        svg += `
            <text
                x="${x(day)}"
                y="${H - 8}"
                text-anchor="middle"
                fill="#68748a"
                font-size="11"
            >
                ${day}/${month}
            </text>
        `;
    }

    // Linha de referência zero

    svg += `
        <line
            x1="${L}"
            x2="${W - R}"
            y1="${y(0)}"
            y2="${y(0)}"
            stroke="#b8bfd0"
        />
    `;

    // Linha do histórico acumulado

    let path = '';

    let connected = false;

    history.forEach((value, i) => {

        if (value === null) {

            connected = false;

            return;
        }

        path +=
            `${connected ? 'L' : 'M'} ` +
            `${x(i + 1)} ${y(value)} `;

        connected = true;
    });

    svg += `
        <path
            d="${path}"
            fill="none"
            stroke="#7028e8"
            stroke-width="2.5"
        />
    `;

    // Pontos do histórico

    history.forEach((value, i) => {

        if (value === null) return;

        svg += `
            <circle
                cx="${x(i + 1)}"
                cy="${y(value)}"
                r="3"
                fill="#7028e8"
            >
                <title>
                    Dia ${i + 1}: ${money(value)}
                </title>
            </circle>
        `;
    });

    // Linha tracejada da previsão

    if (last < days && prediction !== null) {

        svg += `
            <line
                x1="${x(last)}"
                y1="${y(current)}"
                x2="${x(days)}"
                y2="${y(prediction)}"
                stroke="#a16be9"
                stroke-width="2.5"
                stroke-dasharray="7 5"
            />

            <circle
                cx="${x(days)}"
                cy="${y(prediction)}"
                r="4"
                fill="#a16be9"
            >
                <title>
                    Previsão: ${money(prediction)}
                </title>
            </circle>

            <text
                x="${x(days)}"
                y="${y(prediction) - 9}"
                text-anchor="end"
                font-size="12"
                font-weight="bold"
                fill="#7028e8"
            >
                ${money(prediction)}
            </text>
        `;
    }

    $('chart').innerHTML = svg + '</svg>';
}

const INTERVALO_ATUALIZACAO = 24 * 60 * 60 * 1000;

function configurarBotaoAtualizacao() {
    const botao = $('refreshBilling');

    const ultimaAtualizacao = new Date(metadata.updatedAt).getTime();

    if (!Number.isFinite(ultimaAtualizacao)) {
        botao.disabled = true;
        return;
    }

    const proximaAtualizacao = ultimaAtualizacao + INTERVALO_ATUALIZACAO;
    const disponivel = Date.now() >= proximaAtualizacao;

    botao.disabled = !disponivel;

    botao.title = disponivel
        ? 'Consultar novos dados da AWS'
        : 'Próxima atualização disponível em: ' +
        new Date(proximaAtualizacao).toLocaleString('pt-BR');
}

async function atualizarDados() {
    const botao = $('refreshBilling');

    botao.disabled = true;
    botao.classList.add('loading');
    $('refreshText').textContent = 'Atualizando...';

    try {
        const resposta = await fetch('/billing/atualizar', {
            method: 'POST'
        });

        if (resposta.status === 401) {
            window.location.replace('../login.html');
            return;
        }
        const resultado = await resposta.json();

        if (!resposta.ok) {
            throw new Error(resultado.erro || 'Erro na atualização.');
        }

        await carregarDados();

    } catch (erro) {
        console.error('Erro ao atualizar Billing:', erro);
        alert(erro.message);

    } finally {
        botao.classList.remove('loading');
        $('refreshText').textContent = 'Atualizar dados';

        configurarBotaoAtualizacao();
    }
}

// ======================================================
// INICIALIZAÇÃO
// ======================================================

if (exigirCargo(['BioTrace'])) {
    $('refreshBilling').addEventListener('click', atualizarDados);
    $('period').addEventListener('change', render);
    setInterval(configurarBotaoAtualizacao, 60000);
    carregarDados();
}
