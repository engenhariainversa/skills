---
name: postgres-jobs-webhooks
description: Filas e jobs em background no próprio Postgres, sem Redis - claim com FOR UPDATE SKIP LOCKED, retomada de claim abandonado, backoff, job com efeito colateral que não repete, retenção, worker desligável por env e drain() para testes; agendamento por UPDATE condicional; webhooks de saída (outbox na transação, assinatura HMAC com timestamp, retentativa por classe de erro, anti-SSRF com IP fixado); webhooks de entrada (corpo cru, evento gravado, estado lido no provedor, dedupe); Idempotency-Key em POST público; SSE de progresso; purga de cache da Cloudflare e IndexNow como filas. Use sempre que o usuário falar em "fila", "job em background", "worker", "retry", "agendar publicação", "cron", "sem Redis", "SKIP LOCKED", "webhook", "receber webhook do provedor/pagamento", "enviar webhook", "assinatura HMAC", "SSRF", "URL do usuário", "idempotência", "Idempotency-Key", "evento duplicado", "SSE", "progresso em tempo real", "purge de cache" ou "IndexNow".
---

# Jobs, filas e webhooks no Postgres

O Postgres já está no ar, já tem backup e já é transacional. Uma tabela com `FOR UPDATE SKIP LOCKED` aguenta milhares de jobs por minuto, o que cobre quase todo app. Redis entra quando a medição mostrar que o banco não dá conta, não antes.

Uma ideia atravessa a skill inteira: **todo trabalho assíncrono é uma linha com estado**. Isso vale para job, entrega de webhook, evento recebido e purga de cache. A linha nasce na transação que causou o trabalho, um worker a reserva, executa e grava o resultado só se ainda é dono da reserva. Se nada disso acontecer, outra rodada pega a linha de novo.

## Decisões

| Tema | Escolha | Por quê |
|---|---|---|
| Claim | um `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED) RETURNING` por rodada | Uma ida ao banco reserva o lote inteiro, sem corrida entre processos. Esse é o padrão mais maduro das fontes: 6 serviços com teste de integração. O compare-and-set linha a linha também funciona, mas custa N queries por rodada. |
| Tentativa | conta no claim, não no fim | Um processo que morre no meio ainda gasta tentativa, então um crash em loop termina. |
| Dono | `claimedBy` + `attempts` no `WHERE` da gravação | Quem retomou um claim velho incrementou `attempts`, e o worker antigo perde a gravação em silêncio. |
| Abandonado | volta à fila; **vira `dead`** se o job tem efeito externo (`onAbandoned: 'fail'`) | Publicar post, cobrar ou mandar e-mail pode ter acontecido antes do crash. Repetir duplicaria. |
| Timer | `setTimeout` encadeado + flag `running` | Rodadas nunca se sobrepõem, nem com uma rodada lenta. |
| Webhook de entrada | grava, responde 200 e processa na fila | O provedor não espera seu processamento, e a fila é o próprio cron de retry. |

## Passo a passo

### 1. Schema

Copie `assets/prisma/models/*.prisma` para `packages/database/prisma/models/` (um arquivo por domínio, convenção da `monorepo-setup`). Leve só os modelos que for usar. Toda tabela-fila tem as mesmas colunas de controle: `status` (`queued`/`done`/`dead`), `attempts`, `nextAttemptAt`, `claimedBy`, `claimedAt`, `lastError`, `finishedAt`, `createdAt` e `updatedAt`, mais os índices `(status, nextAttemptAt)` e `(status, finishedAt)`. Depois rode `db:migrate:dev --name jobs-e-webhooks`.

### 2. Worker genérico

Copie `assets/src/queue/worker.ts` para `apps/backend/src/queue/`. Cada fila é uma subclasse com `handle(job)`, que devolve `done`, `retry` ou `fail`. Lançar exceção conta como `retry`. A configuração vem do ambiente, com `<NOME>_DISABLED=1` por worker. Ligação no Nest, `kick()`, heartbeat e testes: `references/queue.md`.

### 3. Agendamento

Publicação programada não precisa de fila. Basta um `UPDATE ... SET status='published' WHERE status='scheduled' AND "publishAt" <= now() RETURNING`, que roda num timer. Vários processos podem rodar o mesmo UPDATE, e só um vira cada linha. Detalhes em `references/queue.md` → "Agendamento".

### 4. Webhooks de saída

Copie `assets/src/webhooks/{outbox,dispatcher,sender,signature,url-safety}.ts`.

- `emitWebhook(tx, ...)` vai **dentro** da transação da mudança, com `idempotencyKey` da ocorrência.
- Depois do commit, `dispatcher.kick()`. O kick também roda de novo em 1,5 s, porque o sinal pode chegar antes do commit.
- Assinatura: `X-Webhook-Signature: t=<unix>,v1=<hmac>`. O segredo fica cifrado com o id do endpoint como AAD.
- Classificação: 2xx entrega. 5xx, 408, 429, timeout, rede e DNS repetem. Outros 4xx, 3xx e URL recusada desistem.
- Quando o endpoint fica sem nenhum 2xx durante toda a janela de backoff, ele é desligado e o dono recebe um aviso.

Leia `references/outbound-webhooks.md` e `references/ssrf.md` antes de aceitar a URL de um cliente.

### 5. Webhooks de entrada

`main.ts`: `NestFactory.create(AppModule, { rawBody: true })`. Copie `inbound.controller.ts` e `inbound.worker.ts`, e escreva um `InboundProvider` por provedor (`verify`, `parse`, `fetch`). As regras, em ordem:

1. Confira a assinatura sobre os bytes (`req.rawBody`). Se não bater, responda 401.
2. Grave o evento bruto. `@@unique([provider, deliveryId])`: um P2002 vira `200 duplicate`.
3. Responda 200. Só responda 503 se a gravação falhou.
4. O worker busca o estado **no provedor**. Nunca confie no corpo do webhook.
5. Aplique no domínio de forma idempotente: upsert por `@@unique([provider, providerRef])`.

Detalhes em `references/inbound-webhooks.md`.

### 6. Idempotency-Key

Use `assets/src/idempotency/idempotency.service.ts` em todo POST público que cria algo caro ou que mexe com dinheiro. Corpo igual devolve o recurso já criado. Corpo diferente dá 422. Se a primeira requisição ainda está rodando, a resposta é 409. A chave dura 24 h. Detalhes em `references/idempotency.md`.

### 7. Progresso em tempo real

Para progresso de job visto por uma tela, use SSE: `references/sse.md`. Mande ping a cada 25 s e feche no abort e no estado terminal. Se o app já tem GraphQL Subscriptions (`monorepo-setup`), prefira a subscription.

### 8. Consumidores de exemplo

`assets/src/edge-cache/purge.worker.ts` é a purga de cache da Cloudflare por URL, em lotes de 30 e com cliente fake. O IndexNow segue a mesma forma. Os dois estão em `references/edge-purge-indexnow.md`.

## Arquivos

| Asset | Destino | Papel |
|---|---|---|
| `src/queue/worker.ts` | `apps/backend/src/queue/` | `PgQueueWorker`: claim, retry, reclaim, retenção, kick, drain |
| `src/webhooks/outbox.ts` | `apps/backend/src/webhooks/` | `emitWebhook(tx)` e retenção dos eventos |
| `src/webhooks/dispatcher.ts` | idem | fila de entregas: assina, envia, desliga endpoint |
| `src/webhooks/sender.ts` | idem | POST seguro + `classifyAttempt` |
| `src/webhooks/signature.ts` | idem (e na doc do integrador) | assinar/verificar, `secretMatches`, `sealSecret`/`openSecret` |
| `src/webhooks/url-safety.ts` | idem (ou `packages/` se outro app buscar URL) | `validateUrl`, `isPublicAddress`, `safeLookup` |
| `src/webhooks/inbound.controller.ts` + `inbound.worker.ts` | idem | receber e processar webhook de provedor |
| `src/idempotency/idempotency.service.ts` | `apps/backend/src/idempotency/` | `Idempotency-Key` |
| `src/edge-cache/purge.worker.ts` | `apps/backend/src/edge-cache/` | purga Cloudflare como fila |
| `prisma/models/*.prisma` | `packages/database/prisma/models/` | modelos de exemplo |

Os assets importam `PrismaClient` e `Prisma` de `@repo/database` e, nos controllers, o token `PRISMA` de `../prisma/prisma.module`. Ajuste para o provider de Prisma do seu backend. Num app Next sem Nest, o worker e os webhooks funcionam iguais. Só o controller vira route handler (`await req.text()` é o corpo bruto), e o worker sobe no `instrumentation.ts`.

## Testes

- Em todo teste, os workers sobem com `*_DISABLED=1`. O teste chama `drain({ maxRounds, timeoutMs })`.
- Um teste que dispara trabalho assíncrono só sai depois de ver o estado terminal.
- Fake por env para todo cliente externo: `CACHE_PURGE_FAKE=1`, sender com `allowPrivate` e servidor HTTP local.

Mais em `references/pitfalls.md`.

## Referências

- `references/queue.md`: worker, Nest, kick, heartbeat, agendamento e justificativas.
- `references/outbound-webhooks.md`: outbox, assinatura, retry, desligar endpoint e verificador do receptor.
- `references/ssrf.md`: as duas camadas, as faixas bloqueadas e o porquê de cada regra.
- `references/inbound-webhooks.md`: rawBody, dedupe, nunca confiar no corpo e retry.
- `references/idempotency.md`: Idempotency-Key.
- `references/sse.md`: SSE de progresso.
- `references/edge-purge-indexnow.md`: Cloudflare purge e IndexNow.
- `references/pitfalls.md`: sintoma, causa e regra, incluindo os de pagamento e provedor.
