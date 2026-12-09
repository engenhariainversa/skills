# Webhooks de entrada (provedor → você)

Pagamento, rede social, e-mail transacional, assinatura de documento: o provedor avisa que algo mudou. A regra geral: **aceita, grava, responde 200, depois pensa**.

## Corpo bruto

A assinatura do provedor é calculada sobre os bytes que ele enviou. Um JSON parseado e re-serializado muda espaço, ordem e escape, e a assinatura não bate.

```ts
// apps/backend/src/main.ts
const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
app.useBodyParser('json', { limit: '1mb' });
```

Com `rawBody: true`, `req.rawBody` é o `Buffer` original. No Next (route handler), use `const raw = await req.text()` **antes** de qualquer `req.json()`.

## Fluxo do controller

1. **Provedor pelo path** (`POST /webhooks/:provider`). Provedor desconhecido dá 404.
2. **Assinatura** (`provider.verify(raw, headers)`), HMAC em tempo constante. Se falhar, 401 e **nada é gravado**. Por quê não gravar e responder 200: o 401 é o que a doc dos provedores espera, e gravar requisição sem assinatura enche a tabela com o lixo de quem quiser.
   - Quando o provedor manda um segredo na URL ou no header em vez de HMAC, compare com `secretMatches` (tempo constante, sem vazar o tamanho).
   - O formato do manifesto varia. Alguns assinam `t.corpo`, outros `id:<id>;request-id:<x>;ts:<t>;`. Siga a doc do provedor e mantenha a tolerância de tempo.
3. **Parse mínimo** (`provider.parse`): id da **entrega** (`x-request-id` ou id do evento), tipo e ref do objeto. Formato desconhecido dá 400.
4. **Grava o evento bruto** em `InboundEvent`: corpo exato, headers da allowlist e status `queued`.
   - `@@unique([provider, deliveryId])`. Um P2002 é reenvio do provedor e recebe `200 { duplicate: true }`.
   - **Allowlist de headers**: assinatura, `x-request-id`, `user-agent` e `content-type`. Nunca `authorization`, cookie ou o conjunto inteiro.
5. **Responde 200** e chama `worker.kick()`.
6. **Só responde 503 se a gravação falhou.** Nesse caso nada ficou registrado, e o provedor precisa reenviar. Qualquer outro problema é seu e já está na fila.

Sem rate limit por IP nessa rota: IP de saída de provedor é compartilhado e um limite derruba reenvio legítimo. Teto contra abuso fica no proxy, e o corpo tem limite de 1 MB.

## Processamento (worker)

`InboundWorker` é uma `PgQueueWorker` na tabela `InboundEvent`. Por quê a fila e não `setImmediate` + cron de retry separado: o claim atômico já impede que o controller, o retry e um "reprocessar" da equipe processem o mesmo evento duas vezes. O poll da fila **é** o cron de retry.

Para cada evento:

1. **Busca o estado no provedor** (`provider.fetch(ref)`). **Nunca confie no corpo do webhook.** Qualquer um que descubra a URL pode mandar um corpo, eventos chegam fora de ordem, e o corpo pode estar resumido. O estado atual vem da API, com a sua credencial.
2. Provedor fora (5xx, 429, rede): `retry` com backoff (1, 2, 4, 8 min; 5 tentativas). Provedor diz que não conhece (404): `fail`, porque repetir não muda.
3. **Aplica de forma idempotente** (`applier.apply`):
   - upsert do registro de domínio por `@@unique([provider, providerRef])`;
   - transição só para frente (`pending → paid`, nunca `paid → pending`), num `updateMany where status in (anteriores)`;
   - efeitos (e-mail, webhook de saída, liberar acesso) na mesma transação, pela outbox.

Atenção: são **duas** idempotências diferentes. `(provider, deliveryId)` deduplica a **entrega** (reenvio do mesmo aviso). `(provider, providerRef)` deduplica o **objeto** (o mesmo pagamento avisado como criado, depois como pago). Uma unique em `(provider, ref)` no evento descartaria o segundo aviso, o de "pago".

## Reprocessar à mão

O painel da equipe lista os eventos com `status`, `lastError` e tentativas. "Reprocessar" faz `status='queued', attempts=0, nextAttemptAt=now(), claimedBy=null`. Como o corpo exato está gravado, a assinatura pode ser reverificada.

## Reconciliação

Webhook se perde: provedor fora, URL errada por uma semana, endpoint desligado do lado deles. Tenha um job diário que lista no provedor o que mudou desde a última reconciliação e grava como `InboundEvent` com `deliveryId = reconcile:<ref>:<status>`. Esses eventos passam pelo mesmo worker. Veja em `pitfalls.md` por que a janela usa a data de entrada do dinheiro.

## Variante Next (route handler)

```ts
export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const provider = providers.get((await params).provider);
  if (!provider) return new Response(null, { status: 404 });
  const raw = await req.text();
  if (!provider.verify(Buffer.from(raw), Object.fromEntries(req.headers))) return new Response(null, { status: 401 });
  // ... mesmo fluxo; o worker sobe no instrumentation.ts
}
```
