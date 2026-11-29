var { S3Client, GetObjectCommand } = require("@aws-sdk/client-s3");
var { LambdaClient, InvokeCommand } = require("@aws-sdk/client-lambda");

var s3Client = new S3Client({ region: "us-east-1" });
var lambdaClient = new LambdaClient({ region: "us-east-1" });

var BUCKET = "biotrace-datalake";
var KEY = "billing/custos.json";
var FUNCTION_NAME = "biotrace-billing";

// Buscar os dados financeiros armazenados no S3
async function buscarCustos() {
    var comando = new GetObjectCommand({
        Bucket: BUCKET,
        Key: KEY
    });

    var resposta = await s3Client.send(comando);
    var conteudo = await resposta.Body.transformToString();
    var dados = JSON.parse(conteudo);

    return dados;
}

// Executar a Lambda para atualizar os dados financeiros
async function atualizarCustos() {
    var comando = new InvokeCommand({
        FunctionName: FUNCTION_NAME,
        InvocationType: "RequestResponse",
        Payload: Buffer.from(JSON.stringify({}))
    });

    var resposta = await lambdaClient.send(comando);

    if (resposta.FunctionError) {
        throw new Error("Erro durante a execução da Lambda.");
    }

    var resultado = JSON.parse(
        Buffer.from(resposta.Payload).toString("utf-8")
    );

    if (resultado.statusCode !== 200) {
        throw new Error("A Lambda não conseguiu atualizar os custos.");
    }

    return await buscarCustos();
}

module.exports = {
    buscarCustos,
    atualizarCustos
};