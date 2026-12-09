# Webhooks de saída

## Modelo

```
WebhookEndpoint (url, events[], segredo cifrado, status, lastDeliveredAt)
WebhookEvent    (id, type, idempotencyKey unique, payload)          ← gravado na transação
WebhookDelivery (eventId × endpointId, colunas de fila, último status/resposta)  ← fila do dispatcher
```

O evento e a entrega ficam em tabelas separadas. O payload é gravado uma vez, e cada endpoint tem o seu retry. O "reenviar" do painel cria uma entrega nova para o mesmo evento.

## Outbox na mesma transação

```ts
await prisma.$transaction(async (tx) => {
  const order = await tx.order.update({ where: { id, statusVersion: v }, data: { status: 'paid', statusVersion: { increment: 1 } } });
  await emitWebhook(tx, { ownerId: order.accountId, type: 'order.paid', idempotencyKey: `order:${id}:order.paid:${v + 1}`, data: { orderId: id, status: 'paid' } });
});
dispatcher.kick();
```

- O evento existe **se e somente se** a mudança commitou. Um POST fora da transação perde eventos (crash entre commit e envio) ou inventa eventos (rollback depois do envio).
- `idempotencyKey` identifica a ocorrência: `<recurso>:<id>:<evento>:<versão>`. Dois caminhos que gravam a mesma mudança (dois workers, uma recuperação) geram a mesma chave. O `skipDuplicates` descarta a segunda.
- O payload tem ids, status e códigos de erro estáveis. Conteúdo, dado pessoal e chave ficam fora: o integrador busca o resto na API com a credencial dele.
- O formato é `{ id, type, occurredAt, data }`. O `id` do evento também vai no header `X-Webhook-Id`, para o receptor deduplicar.

## Assinatura

```
X-Webhook-Signature: t=1767225600,v1=5f2b...e9
X-Webhook-Id:        <id do evento>
X-Webhook-Event:     order.paid
```

`v1 = hex(HMAC-SHA256(segredo, "<t>.<corpo bruto>"))`.

- `t` entra no HMAC, e o receptor recusa diferença maior que 300 s. Uma requisição capturada não serve depois.
- Cada tentativa assina de novo com `t` atual, e o corpo é sempre o mesmo, byte a byte.
- O relógio é lido por envio, não por rodada: uma rodada longa assinaria com `t` velho.
- Mais de um `v1` é aceito. Na troca de segredo, assine com o velho e o novo por um tempo.
- `whsec_` + 32 bytes aleatórios em base64url. O segredo aparece uma vez, na criação. Depois fica cifrado com AES-256-GCM, com o id do endpoint como AAD (`sealSecret`), e só o dispatcher abre.

Por quê `t=,v1=` num header só, e não timestamp e assinatura em headers separados: é o formato que integradores já sabem verificar (Stripe e afins) e permite rotação de segredo sem header novo.

## Verificador para o receptor

Publique na documentação (e use no seu próprio app que recebe) a função `verifyWebhookSignature` de `signature.ts`. Ela usa só `node:crypto`. O receptor deve:

1. Ler o corpo **bruto**: `await req.text()` no Next ou `rawBody` no Nest/Express. Se o JSON for re-serializado, a assinatura não bate.
2. Verificar a assinatura e responder 401 se falhar.
3. Deduplicar por `X-Webhook-Id`.
4. Responder 2xx rápido e processar depois.

## Envio

`SafeWebhookSender` (detalhes de SSRF em `ssrf.md`):

- prazo total de 10 s, cobrindo conexão, envio e primeira resposta;
- `agent: false`: conexão nova por envio, sem socket reaproveitado para um IP velho;
- redirect não é seguido, e 3xx conta como falha definitiva;
- a resposta é lida até 1 KiB e o socket é destruído. Antes de gravar, os caracteres de controle saem, porque o Postgres recusa `\u0000` em `text`;
- nada é logado além de ids. URL e corpo podem ter token do integrador.

## Classificação da tentativa

| Resultado | Decisão |
|---|---|
| 2xx | entregue |
| 5xx, 408, 429 | repete com backoff |
| timeout, conexão recusada/resetada, DNS | repete |
| outro 4xx, 3xx | desiste: o endpoint recusou, repetir não muda |
| URL inválida, endereço privado | desiste: a URL está errada |
| endpoint desligado, segredo ilegível | desiste |

Backoff: 30 s, 2 min, 10 min, 1 h, 6 h. São 6 tentativas em cerca de 7 h.

## Desligar endpoint e avisar

Quando uma entrega vira `dead` **e** o endpoint não teve nenhum 2xx desde que o evento nasceu, o endpoint ficou quebrado durante toda a janela de backoff. Nesse caso o dispatcher faz o `UPDATE ... SET status='DISABLED' WHERE status='ACTIVE' AND (lastDeliveredAt IS NULL OR lastDeliveredAt < evento.createdAt)` e avisa o dono (e-mail ou painel) com a URL mascarada (só a origem).

- O UPDATE é condicional: falhas simultâneas desligam e avisam uma vez só.
- Por quê não "N falhas seguidas": com entregas paralelas no mesmo endpoint, o contador corre, e um 2xx no meio zera o que não devia.
- `lastDeliveredAt` só anda para frente e é gravado mesmo se o claim foi perdido. O endpoint respondeu, então está vivo.
- Reativar é ação do dono no painel. Ao reativar, ofereça reenviar os eventos `dead` do período.

## Painel do integrador

Mínimo útil:

- lista de entregas com status, `lastStatusCode`, `lastError`, os primeiros bytes da resposta e as tentativas;
- botão "reenviar", que cria uma entrega nova;
- botão "testar", que emite um evento `ping` só para aquele endpoint;
- "girar segredo".

## Retenção

`purgeOldWebhookEvents(prisma, 30)` num job diário com chave própria de liga/desliga. Os eventos são apagados em lotes de 1000 e as entregas vão junto por cascade.
