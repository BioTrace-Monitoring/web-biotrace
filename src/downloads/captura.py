import csv
import getpass
import hashlib
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
import uuid

import boto3
import mysql.connector
import psutil
from dotenv import load_dotenv
from rich.console import Console
from rich.panel import Panel
from rich.table import Table
from rich.text import Text
from rich.prompt import Prompt

load_dotenv()
console = Console()


def aviso(mensagem, estilo="#A855F7"):
    console.print(f"[{estilo}]•[/{estilo}] {mensagem}")


INTERVALO_COLETA = int(os.getenv('INTERVALO_COLETA', '180'))
# Os lotes seguem horas do relógio em UTC.
BUCKET = os.getenv('S3_BUCKET', '')
REGIAO = os.getenv('AWS_REGION', 'us-east-1')
RAIZ = Path(os.getenv('PASTA_BRONZE', 'bronze'))


METRICAS = {
    'cpu_percent', 'cpu_por_nucleo', 'temperatura_cpu',
    'memoria_percent', 'memoria_disponivel_gb', 'disco_percent',
    'disco_livre_gb', 'rede_bytes_enviados', 'rede_bytes_recebidos',
    'rede_erros_entrada', 'rede_erros_saida', 'uptime_horas',
    'processos_ativos',
}


def conectar():
    return mysql.connector.connect(
        host=os.getenv('DB_HOST', 'localhost'),
        port=int(os.getenv('DB_PORT', '3306')),
        user=os.getenv('DB_USER'),
        password=os.getenv('DB_PASSWORD'),
        database=os.getenv('DB_NAME', 'biotrace'),
        connection_timeout=10,
    )


def consultar(conexao, sql, parametros):
    conexao.ping(reconnect=True, attempts=3, delay=2)
    cursor = conexao.cursor(dictionary=True)
    try:
        cursor.execute(sql, parametros)
        return cursor.fetchall()
    finally:
        cursor.close()


def autenticar(conexao):
    while True:
        email = Prompt.ask('[bold #A855F7]E-mail[/bold #A855F7]').strip()
        senha = getpass.getpass('Senha: ')
        if not email or not senha:
            aviso('Informe e-mail e senha.', 'yellow')
            continue

        hash_senha = hashlib.sha256(senha.encode('utf-8')).hexdigest()
        usuarios = consultar(conexao, '''
            SELECT id_usuario, nome_usuario, fk_empresa, fk_cargo
            FROM usuario
            WHERE email_usuario = %s AND senha_usuario = %s
        ''', (email, hash_senha))
        if usuarios:
            return usuarios[0]
        aviso('Credenciais inválidas.', 'red')


def selecionar_equipamento(conexao, usuario):
    while True:
        numero_serie = Prompt.ask('[bold #A855F7]Número de série do equipamento[/bold #A855F7]').strip()
        if not numero_serie:
            aviso('Número de série obrigatório.', 'yellow')
            continue
        registros = consultar(conexao, '''
            SELECT e.id_equipamento, e.numero_serie, e.fk_lote AS lote_id,
                   l.numero_lote,
                   l.fk_empresa
            FROM equipamento e
            JOIN lote_equipamento l ON l.id_lote_equipamento = e.fk_lote
            JOIN empresa emp ON emp.id_empresa = l.fk_empresa
            WHERE e.numero_serie = %s AND l.fk_empresa = %s
              AND emp.ativo = TRUE
        ''', (numero_serie, usuario['fk_empresa']))
        if registros:
            return registros[0]
        aviso('Equipamento não encontrado ou sem acesso autorizado.', 'red')


def buscar_metricas(conexao, id_equipamento):
    registros = consultar(conexao, '''
        SELECT DISTINCT tm.tipo_metrica
        FROM metrica m
        JOIN tipo_metrica tm ON tm.id_tipo_metrica = m.fk_tipo_metrica
        JOIN componente c ON c.id_componente = m.fk_componente
        WHERE c.fk_equipamento = %s
        ORDER BY tm.tipo_metrica
    ''', (id_equipamento,))
    nomes = [r['tipo_metrica'] for r in registros]
    desconhecidas = [nome for nome in nomes if nome not in METRICAS]
    if desconhecidas:
        aviso('Métricas não suportadas: ' + ', '.join(desconhecidas), 'yellow')
    return [nome for nome in nomes if nome in METRICAS]


def temperatura_cpu():
    try:
        sensores = psutil.sensors_temperatures()
        for chave in ('coretemp', 'k10temp', 'cpu_thermal'):
            for sensor in sensores.get(chave, []):
                if sensor.current is not None:
                    return round(sensor.current, 2)
    except (AttributeError, OSError):
        pass
    return None


def coletar(nomes, numero_serie):
    agora = datetime.now().astimezone()
    resultado = {'timestamp': agora.isoformat(timespec='seconds'),
                 'numero_serie': numero_serie}
    memoria = psutil.virtual_memory() if {'memoria_percent', 'memoria_disponivel_gb'} & set(nomes) else None
    disco = psutil.disk_usage(os.path.abspath(os.sep)) if {'disco_percent', 'disco_livre_gb'} & set(nomes) else None
    rede = psutil.net_io_counters() if any(nome.startswith('rede_') for nome in nomes) else None
    valores = {
        'cpu_percent': lambda: psutil.cpu_percent(interval=0.2),
        'cpu_por_nucleo': lambda: json.dumps(psutil.cpu_percent(interval=0.2, percpu=True)),
        'temperatura_cpu': temperatura_cpu,
        'memoria_percent': lambda: memoria.percent,
        'memoria_disponivel_gb': lambda: round(memoria.available / 1024**3, 2),
        'disco_percent': lambda: disco.percent,
        'disco_livre_gb': lambda: round(disco.free / 1024**3, 2),
        'rede_bytes_enviados': lambda: rede.bytes_sent if rede else None,
        'rede_bytes_recebidos': lambda: rede.bytes_recv if rede else None,
        'rede_erros_entrada': lambda: rede.errin if rede else None,
        'rede_erros_saida': lambda: rede.errout if rede else None,
        'uptime_horas': lambda: round((time.time() - psutil.boot_time()) / 3600, 2),
        'processos_ativos': lambda: len(psutil.pids()),
    }
    for nome in nomes:
        try:
            resultado[nome] = valores[nome]()
        except (OSError, RuntimeError, ValueError, AttributeError) as erro:
            aviso(f'Falha ao coletar {nome}: {erro}', 'red')
            resultado[nome] = None
    return resultado


def nome_seguro(texto):
    return re.sub(r'[^A-Za-z0-9_.-]', '_', texto)


def pasta_equipamento(equipamento):
    return (RAIZ / f"empresa_id={equipamento['fk_empresa']}" /
            f"numero_serie={nome_seguro(equipamento['numero_serie'])}")

def caminho_lote(pasta, equipamento, agora):
    data = agora.strftime('%Y-%m-%d')
    horario = agora.strftime('%H-%M-%S')
    numero_serie = nome_seguro(equipamento['numero_serie'])
    identificador = uuid.uuid4().hex

    nome = f'{numero_serie}-{horario}-{identificador}.csv'

    return pasta / f'data={data}' / nome

def salvar(caminho, linha, colunas):
    caminho.parent.mkdir(parents=True, exist_ok=True)
    novo = not caminho.exists() or caminho.stat().st_size == 0
    with caminho.open('a', newline='', encoding='utf-8') as arquivo:
        writer = csv.DictWriter(arquivo, fieldnames=colunas, delimiter=';')
        if novo:
            writer.writeheader()
        writer.writerow(linha)
        arquivo.flush()


def inicio_hora(timestamp):
    return timestamp.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)


def lote_encerrado(caminho, agora):
    """Arquivos da hora corrente permanecem locais, inclusive após reinício."""
    try:
        with caminho.open(newline='', encoding='utf-8') as arquivo:
            registros = list(csv.DictReader(arquivo, delimiter=';'))
        if not registros:
            return False
        for registro in registros:
            timestamp = datetime.fromisoformat(registro['timestamp'])
            if timestamp.tzinfo is None or timestamp >= inicio_hora(agora):
                return False
        return True
    except (OSError, ValueError, KeyError, TypeError, csv.Error) as erro:
        aviso(f'Não foi possível validar o lote {caminho.name}: {erro}', 'red')
        return False


def tentar_enviar(pasta, equipamento, cliente, ativo=None):
    if cliente is None:
        return

    for caminho in sorted(pasta.glob('data=*/*.csv')):

        # Nunca enviar o lote que ainda está recebendo registros
        if caminho == ativo:
            continue

        marcador = caminho.with_suffix('.enviado')

        # Ignorar lotes que já foram enviados
        if marcador.exists():
            continue

        if not lote_encerrado(caminho, datetime.now(timezone.utc)):
            continue

        chave = (
            f"bronze/empresa_id={equipamento['fk_empresa']}/"
            f"numero_serie={nome_seguro(equipamento['numero_serie'])}/"
            f"{caminho.parent.name}/{caminho.name}"
        )

        try:
            cliente.upload_file(str(caminho), BUCKET, chave)

            marcador.touch()

            aviso(f'[green]Lote enviado[/green]  [dim]s3://{BUCKET}/{chave}[/dim]', 'green')

        except Exception as erro:
            aviso(f'Falha no S3 ([bold]{caminho.name}[/bold]): {erro}', 'red')

def executar():
    if INTERVALO_COLETA <= 0:
        raise ValueError('Intervalos devem ser positivos.')
    conexao = conectar()
    try:
        usuario = autenticar(conexao)
        equipamento = selecionar_equipamento(conexao, usuario)
        nomes = buscar_metricas(conexao, equipamento['id_equipamento'])
        if not nomes:
            aviso('Nenhuma métrica suportada cadastrada para o equipamento.', 'yellow')
            return
        pasta = pasta_equipamento(equipamento)
        pasta.mkdir(parents=True, exist_ok=True)
        cliente = boto3.client('s3', region_name=REGIAO) if BUCKET else None
        resumo = Table.grid(padding=(0, 2))
        resumo.add_column(style="bold #A855F7", no_wrap=True)
        resumo.add_column(style="white")
        resumo.add_row("Equipamento", str(equipamento['numero_serie']))
        resumo.add_row("Empresa", str(equipamento['fk_empresa']))
        resumo.add_row("Coleta", f"a cada {INTERVALO_COLETA}s")
        resumo.add_row("Lotes", "Por hora do relógio (UTC)")
        resumo.add_row("Destino", f"s3://{BUCKET}/bronze/" if BUCKET else "Somente local")
        resumo.add_row("Métricas", f"{len(nomes)} habilitadas")
        console.print(Panel(resumo, title="[bold]Monitoramento ativo[/bold]", border_style="#A855F7"))
        console.print("[dim]Métricas:[/dim] " + ", ".join(nomes))

        if cliente is None:
            aviso('S3_BUCKET não configurado: somente CSV local.', 'yellow')

        ativo = None
        colunas = ['timestamp', 'numero_serie', 'lote_id', 'numero_lote'] + nomes

        proxima = time.monotonic()
        periodo_ativo = None
        tentar_enviar(pasta, equipamento, cliente)

        try:
            while True:
                agora = datetime.now(timezone.utc)
                periodo = inicio_hora(agora)
                if periodo_ativo != periodo:
                    if ativo is not None:
                        aviso(f'Lote fechado: {ativo.name}', 'yellow')
                    ativo = None
                    periodo_ativo = periodo
                    try:
                        atualizadas = buscar_metricas(conexao, equipamento['id_equipamento'])
                        if atualizadas:
                            nomes = atualizadas
                            colunas = ['timestamp', 'numero_serie', 'lote_id', 'numero_lote'] + nomes
                    except mysql.connector.Error as erro:
                        aviso(f'Não foi possível atualizar as métricas: {erro}', 'yellow')
                    tentar_enviar(pasta, equipamento, cliente)

                if time.monotonic() < proxima:
                    segundos_hora = (periodo + timedelta(hours=1) - agora).total_seconds()
                    time.sleep(max(0, min(proxima - time.monotonic(), segundos_hora)))
                    continue

                linha = coletar(nomes, equipamento['numero_serie'])
                linha['lote_id'] = equipamento['lote_id']
                linha['numero_lote'] = equipamento['numero_lote']
                periodo_linha = inicio_hora(datetime.fromisoformat(linha['timestamp']))
                if periodo_linha != periodo_ativo:
                    ativo = None
                    periodo_ativo = periodo_linha
                if ativo is None:
                    ativo = caminho_lote(pasta, equipamento, periodo_linha)
                    aviso(f'Novo lote: {ativo.name}')
                salvar(ativo, linha, colunas)
                tentar_enviar(pasta, equipamento, cliente, ativo=ativo)
                cpu = linha.get('cpu_percent')
                memoria = linha.get('memoria_percent')
                cpu_texto = f"{cpu:.1f}%" if isinstance(cpu, (int, float)) else "—"
                memoria_texto = f"{memoria:.1f}%" if isinstance(memoria, (int, float)) else "—"
                console.print(
                    f"[dim]{linha['timestamp']}[/dim]  [green]●[/green] "
                    f"[white]Coleta salva[/white]  [dim]CPU[/dim] {cpu_texto}  "
                    f"[dim]RAM[/dim] {memoria_texto}"
                )
                proxima = time.monotonic() + INTERVALO_COLETA
        except KeyboardInterrupt:
            console.print('\n[yellow]Encerrando coleta...[/yellow]')
        finally:
            aviso('Enviando lotes encerrados; a hora corrente permanece local.', 'yellow')

            ativo = None

            tentar_enviar(pasta, equipamento, cliente, ativo=ativo)

            aviso('Arquivos locais preservados.', 'green')
    finally:
        conexao.close()


if __name__ == '__main__':
    console.print(Panel.fit('[bold #A855F7]BioTrace[/bold #A855F7]  [white]• Captura de métricas[/white]', border_style='#A855F7'))
    try:
        executar()
    except (mysql.connector.Error, ValueError) as erro:
        aviso(f'Erro: {erro}', 'red')
        raise SystemExit(1)
    except (KeyboardInterrupt, EOFError):
        console.print('\n[yellow]Operação cancelada.[/yellow]')