# Purga de cache da Cloudflare e IndexNow como filas

Os dois são avisos para fora, disparados por uma mudança de conteúdo público (publicar, despublicar, editar ou apagar). Os dois seguem a mesma forma: o asset `assets/src/edge-cache/purge.worker.ts` é o modelo, e o IndexNow é uma cópia com outro cliente.

## Regras comuns

- **Enfileira depois do commit, nunca dentro da transação.** Um aviso que falha não pode desfazer a publicação. A fila garante a entrega depois.
- **Só enfileira se está configurado.** Sem credencial e sem fake, `enqueue` é no-op. Ambiente de dev nunca bate na API real por acidente.
- **Cliente fake por env** (`CACHE_PURGE_FAKE=1`, `INDEXNOW_FAKE=1`): nada sai da máquina, e `FakePurgeClient.calls` vira o assert do teste. Ele loga a contagem, nunca o token ou a chave.
- **Nunca lança para quem chamou.** Uma falha ao enfileirar só loga a classe do erro.
- **Classificação:** 2xx enviado. 4xx (menos 408/429) é falha definitiva: token, zona ou URL errados. O resto repete. Backoff de 1 min multiplicado por 4 até 12 h, com 8 tentativas.

## Cloudflare: purga por URL

- `POST /zones/{zone}/purge_cache` com `{ "files": [urls] }`. Funciona em todos os planos.
- **No máximo 30 URLs por pedido** fora do Enterprise. Por isso cada linha da fila guarda até 30 URLs (`urls String[]`), e `enqueuePurge` quebra a lista.
- **Token só com a permissão Zone › Cache Purge**, só na zona do app. Um token com DNS Edit ou Account vazado vira tomada de domínio.
- A purga é da URL **exata, query incluída**. Liste as variações que o app realmente serve: o post com e sem `?locale=`, a primeira página das listagens em que ele aparece e o sitemap. Páginas além da primeira ficam com TTL curto de borda, em vez de purga.
- Variáveis: `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_API_TOKEN`, `CACHE_PURGE_FAKE`, `CACHE_PURGE_DISABLED` e `CACHE_PURGE_POLL_MS`.

## IndexNow

Avisa Bing, Yandex e outros mecanismos de que uma URL mudou. O Google não usa.

- `POST https://api.indexnow.org/indexnow` com `{ host, key, urlList }`, um pedido por host. O protocolo aceita até 10.000 URLs por pedido.
- A chave é um arquivo `https://<host>/<key>.txt` servido pelo site, com a própria chave como conteúdo. Gere uma chave por site e sirva o arquivo numa rota do Next.
- Classificação própria: 200/202 enviado, 400/422 definitivo. **O 403 repete**: a chave ainda não foi verificada, talvez porque o deploy do arquivo não terminou.
- Deduplique contra a fila: antes de enfileirar, tire as URLs que já estão numa linha `queued` do mesmo host (`WHERE host = $1 AND status = 'queued' AND urls && $2::text[]`). Publicar e editar em seguida não gera dois avisos.
- Variáveis: `INDEXNOW_ENDPOINT`, `INDEXNOW_FAKE`, `INDEXNOW_DISABLED` e `INDEXNOW_POLL_MS`.

## Esqueleto do IndexNow sobre o worker

```ts
export class IndexNowWorker extends PgQueueWorker {
  constructor(prisma: PrismaClient, private readonly client: IndexNowClient) {
    super(prisma, { name: 'indexnow', table: 'IndexNowPing', columns: ['host', 'key', 'urls'], /* ... */ onAbandoned: 'retry', retentionDays: 7 });
  }
  protected async handle(job: ClaimedJob): Promise<JobOutcome> {
    const status = await this.client.submit({ host: job.host as string, key: job.key as string, urlList: job.urls as string[] });
    if (status === 200 || status === 202) return { kind: 'done' };
    if (status === 400 || status === 422) return { kind: 'fail', error: `http_${status}` };
    return { kind: 'retry', error: status === null ? 'network' : `http_${status}` };
  }
}
```
