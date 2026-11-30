// O Docker pode definir o ambiente por variável. Localmente, o padrão é desenvolvimento.
var ambiente_processo = process.env.AMBIENTE_PROCESSO || 'desenvolvimento';

// Seleciona o arquivo .env correspondente ao ambiente definido acima
// producao -> le as variáveis de .env
// desenvolvimento ->le as variáveis de .env.dev
var caminho_env = ambiente_processo === 'producao' ? '.env' : '.env.dev';

// Carrega as variáveis de ambiente do arquivo selecionado
require("dotenv").config({ path: caminho_env });
process.env.AMBIENTE_PROCESSO ||= ambiente_processo;

var express = require("express"); // Framework principal do servidor
var cors = require("cors"); // Libera requisições de origens externas
var path = require("path"); // Manipulação de caminhos de arquivos

// Porta e host são lidos do arquivo .env para facilitar configuração por ambiente
var PORTA_APP = process.env.APP_PORT || 3000;
var HOST_APP = process.env.APP_HOST || "localhost";

var app = express();

// Cada router agrupa os endpoints de um módulo específico da aplicação
var usuarioRouter = require("./src/routes/usuario");
var empresaRouter = require("./src/routes/empresa");
var hospitalRouter = require("./src/routes/hospital");
var equipamentoRouter = require("./src/routes/equipamento");
var engenhariaRouter = require("./src/routes/engenharia");
var analiseLotesRouter = require("./src/routes/analiseLotes");
var dashboardAlertasRouter = require("./src/routes/dashboardAlertas");
var billingRouter = require("./src/routes/billing");
var mapaRouter = require("./src/routes/mapa");
var chamadosRouter = require("./src/routes/chamados");
var baseRouter = require("./src/routes/base");

// Habilita CORS para permitir requisições de outros domínios/portas
app.use(cors());

// Interpreta requisições com corpo em JSON
app.use(express.json());

// Interpreta requisições com corpo em formato de formulário HTML
app.use(express.urlencoded({ extended: false }));

// Mantém funcionando os links com o nome anterior da página.
app.get("/painel_cliente/dash-eficencia-chamados.html", (req, res) => {
    res.redirect("/painel_cliente/dash-eficiencia-chamados.html");
});

// Serve arquivos estáticos (HTML, CSS, JS, imagens) da pasta /public
app.get("/painel_cliente/realocar-funcionarios", (req, res) => {
    res.redirect("/painel_cliente/realocar-funcionarios.html");
});
app.use(express.static(path.join(__dirname, "public")));

// Cada rota é montada em um prefixo de URL correspondente ao seu módulo
app.use("/usuario", usuarioRouter);
app.use("/empresa", empresaRouter);
app.use("/hospital", hospitalRouter)
app.use("/equipamento", equipamentoRouter);
app.use("/engenharia", engenhariaRouter);
app.use("/analise-lotes", analiseLotesRouter);
app.use("/dashboard-alertas", dashboardAlertasRouter);
app.use("/billing", billingRouter);
app.use("/mapa", mapaRouter);
app.use("/chamados", chamadosRouter);
app.use("/bases", baseRouter);

// Coloca o servidor para escutar na porta definida nas variáveis de ambiente
app.listen(PORTA_APP, function ()
{
    console.log(`
    ##   ##  ######   #####             ####       ##     ######     ##              ##  ##    ####    ######  
    ##   ##  ##       ##  ##            ## ##     ####      ##      ####             ##  ##     ##         ##  
    ##   ##  ##       ##  ##            ##  ##   ##  ##     ##     ##  ##            ##  ##     ##        ##   
    ## # ##  ####     #####    ######   ##  ##   ######     ##     ######   ######   ##  ##     ##       ##    
    #######  ##       ##  ##            ##  ##   ##  ##     ##     ##  ##            ##  ##     ##      ##     
    ### ###  ##       ##  ##            ## ##    ##  ##     ##     ##  ##             ####      ##     ##      
    ##   ##  ######   #####             ####     ##  ##     ##     ##  ##              ##      ####    ######  
    \n\n                                                                                            
    Servidor do seu site já está rodando! Acesse o caminho a seguir para visualizar .: http://${HOST_APP}:${PORTA_APP} :. \n
    Você está rodando sua aplicação em ambiente de .:${process.env.AMBIENTE_PROCESSO}:. \n
    \tSe .:desenvolvimento:. você está se conectando ao banco local. \n
    \tSe .:producao:. você está se conectando ao banco remoto. \n
    \t\tPara selecionar o ambiente, defina AMBIENTE_PROCESSO antes de iniciar o servidor.\n`);
});
