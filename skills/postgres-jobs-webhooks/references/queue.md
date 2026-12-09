# Fila no Postgres

## O ciclo de uma linha

```
            enfileira (na transação da mudança)
                       │
                       ▼
   ┌──────────── queued ◄─────────────── retry (nextAttemptAt = now + backoff)
   │   claim: claimedBy, claimedAt, attempts+1        ▲
   │              │                                   │
   │              ▼                                   │
   │          handle(job) ── done ──► done            │
   │              ├──────── retry ──(attempts < max)──┘
   │              └──────── fail / retry no limite ──► dead
   │
   └─ claimedAt velho (processo morreu):
        onAbandoned 'retry' → claim de novo
        onAbandoned 'fail' ou sem tentativa → dead ('INTERRUPTED')
```

`claimedBy != null` com `status = 'queued'` significa "rodando". Não existe status `running`: menos um estado para destravar.

## Claim

```sql
UPDATE "Job" q
SET "claimedBy" = $worker, "claimedAt" = now(), attempts = q.attempts + 1, "updatedAt" = now()
WHERE q.id IN (
  SELECT id FROM "Job"
  WHERE status = 'queued' AND "nextAttemptAt" <= now() AND attempts < $max
    AND ("claimedAt" IS NULL OR "claimedAt" < now() - make_interval(secs => $reclaim))
  ORDER BY "nextAttemptAt", "createdAt"
  LIMIT $batch
  FOR UPDATE SKIP LOCKED
)
RETURNING q.id, q.attempts, ...
```

- `SKIP LOCKED` evita que dois processos esperem pela mesma linha. Cada um pega linhas diferentes.
- A tentativa conta aqui. Se contasse no fim, um job que derruba o processo rodaria para sempre.
- O relógio é o do banco (`now()`), nunca o do processo: com vários containers, relógios divergem.

Por quê o UPDATE em lote e não o compare-and-set por linha (`updateMany where id and attempts = lido`): o CAS funciona e é o que dá para fazer no Prisma sem SQL cru, mas custa uma query por linha e precisa de uma leitura antes. O UPDATE em lote resolve a rodada em uma ida.

**Justiça entre donos.** Se uma fila mistura donos (endpoints, contas), um dono com backlog enche o lote. Limite por dono dentro da subquery com `row_number() OVER (PARTITION BY "endpointId" ORDER BY ...) <= 10`, ou pagine o candidato excluindo donos saturados. Só faça isso quando o caso aparecer.

**Limite por conta (concorrência).** Para "no máximo N jobs rodando por workspace", serialize o claim com `pg_advisory_xact_lock(<constante>)` numa transação e conte os que estão rodando dentro do `WHERE`. Sem o lock, dois claims simultâneos contam o mesmo número e passam do limite.

## Gravação só se ainda dono

```sql
UPDATE "Job" SET status = 'done', ... WHERE id = $id AND "claimedBy" = $worker AND attempts = $attemptsDoClaim
```

Se o `count` vier 0, outro worker retomou o job, e quem perdeu só loga `claim lost`. Isso acontece quando o handler demora mais que `reclaimMs`. Para jobs longos, use `heartbeatMs`: um intervalo renova `claimedAt` enquanto o handler roda (por exemplo heartbeat a 30 s e reclaim a 2 min).

## Efeito colateral: falhar em vez de repetir

Um job que chama algo externo e não idempotente (publicar numa rede social, cobrar, mandar SMS) pode ter completado a chamada antes do crash. Se ele voltar à fila, o efeito duplica. Para esses jobs, use `onAbandoned: 'fail'`: o claim abandonado vira `dead` com `INTERRUPTED`, e a tela mostra "confira no destino antes de tentar de novo". O reprocessamento é manual e zera `attempts`.

Quando o destino aceita chave de idempotência, mande uma chave derivada do id do job e use `'retry'`.

## Backoff e limite

`backoffSeconds` é a espera antes da tentativa n+1. O último valor se repete. Valores típicos:

| Fila | Tentativas | Backoff |
|---|---|---|
| webhook de saída | 6 | 30 s, 2 min, 10 min, 1 h, 6 h |
| evento de entrada | 5 | 1, 2, 4, 8 min |
| purga de cache / IndexNow | 8 | 1 min ×4 até 12 h |

Erro definitivo (4xx, validação, recurso sumiu) devolve `fail` na hora. Gastar tentativas com um 404 só atrasa o diagnóstico.

## Retenção

`retentionDays` apaga `done`/`dead` velhos em lotes de 1000 (`DELETE ... WHERE id IN (SELECT ... LIMIT 1000)`), no máximo uma vez por hora por processo. Um `DELETE` único de meses de histórico trava a tabela e incha o WAL.

## Ligar no NestJS

```ts
// apps/backend/src/queue/jobs.worker.ts
@Injectable()
export class JobsWorker extends PgQueueWorker implements OnModuleInit, OnModuleDestroy {
  constructor(@Inject(PRISMA) prisma: PrismaClient) {
    super(prisma, {
      name: 'jobs', table: 'Job', columns: ['type', 'payload'],
      disabled: envFlag(process.env, 'JOBS_DISABLED'),
      pollMs: envPositive(process.env, 'JOBS_POLL_MS', 5_000),
      batch: 10, reclaimMs: 120_000, maxAttempts: 5,
      backoffSeconds: [30, 120, 600, 3_600], onAbandoned: 'retry', retentionDays: 30,
    }, new Logger('JobsWorker'));
  }
  onModuleInit() { this.start(); }
  onModuleDestroy() { return this.stop(); }
  protected async handle(job: ClaimedJob): Promise<JobOutcome> {
    switch (job.type) { /* ... */ default: return { kind: 'fail', error: 'unknown_type' }; }
  }
}
```

Uma classe que recebe argumentos que não são providers (como `WebhookDispatcher`, com sender e notifier) entra no módulo por `useFactory`:

```ts
{ provide: WebhookDispatcher, inject: [PRISMA, MailService],
  useFactory: (prisma, mail) => new WebhookDispatcher(prisma, new SafeWebhookSender({ allowPrivate: allowPrivateFromEnv() }), mail) }
```

e chame `start()`/`stop()` num `OnModuleInit`/`OnModuleDestroy` do módulo.

Next sem Nest: suba os workers no `instrumentation.ts` (`register()` com `process.env.NEXT_RUNTIME === 'nodejs'`).

## kick: rodar já, sem esperar o poll

Quem enfileira chama `worker.kick()` depois do commit. O kick roda uma rodada logo e outra 1,5 s depois. Pedidos em rajada viram uma única rodada atrasada. Se a rodada atual ainda está rodando, outra roda logo em seguida. A segunda rodada existe porque, se o kick sai de dentro da transação (num listener ou num `notify`), a primeira rodada não vê a linha ainda sem commit. O poll continua sendo a rede de segurança.

## Ligar e desligar

Cada worker tem o seu `<NOME>_DISABLED=1`. Os testes desligam todos e chamam `tick()`/`drain()`. Em produção, desligar um worker isola uma fila problemática sem parar as outras. Quando existe um processo só de worker, o processo web roda com os workers desligados.

## drain() nos testes

```ts
await worker.drain({ maxRounds: 20, timeoutMs: 60_000 });
```

O drain repete o `tick()` até uma rodada não pegar nada. Ele lança `did not drain (maxRounds=..., timeoutMs=...)` quando o orçamento acaba. Sob CI com CPU limitada, aumente o orçamento do teste que faz trabalho pesado ou troque a etapa pesada por um stub. Nunca aumente o padrão global.

## Agendamento por UPDATE condicional

Publicação programada, expiração e lembretes com hora marcada não precisam de claim. A transição em si é a reserva:

```ts
async publishDue() {
  const rows = await this.prisma.$transaction(async (tx) => {
    const flipped = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      UPDATE "Post" SET status = 'published', "updatedAt" = now()
      WHERE status = 'scheduled' AND "publishAt" <= now()
      RETURNING id`);
    for (const row of flipped) await emitWebhook(tx, { /* post.published */ });
    return flipped;
  });
  // Depois do commit: só o processo cujo UPDATE virou a linha anuncia (purga, IndexNow).
  for (const row of rows) await enqueuePurge(this.prisma, urlsOf(row));
  return rows.length;
}
```

Esse UPDATE roda num `setTimeout`/`setInterval` com `PUBLISH_SCHEDULER_DISABLED=1` e poll de 30 s. Uma condição que pode mudar no meio (por exemplo "exige revisão") vai **no próprio WHERE**. Se for checada antes, ela corre com quem a altera.

Cron do `@nestjs/schedule` (`@Cron('0 3 * * *')`) serve para tarefa diária idempotente (fechar fatura, gerar cobrança do mês). A idempotência vem de uma unique no banco, nunca de "o cron só roda uma vez".
