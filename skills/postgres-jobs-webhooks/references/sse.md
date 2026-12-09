# SSE para progresso de job

Uma tela que espera um job (transcrição, importação, geração) pode fazer polling ou abrir um stream. SSE (`text/event-stream`) é HTTP comum: passa por nginx e Cloudflare, reconecta sozinho no browser (`EventSource`) e não precisa de biblioteca.

Quando usar o quê:

- O app já tem GraphQL Subscriptions (`monorepo-setup`): use a subscription.
- Rota REST/Next, ou consumidor externo: use SSE.
- Atualização a cada minuto ou mais: polling simples.

## Regras

1. **Primeiro evento na hora**, com o estado atual. Quem conecta depois do fim recebe o terminal e o stream fecha.
2. **Ping a cada 25 s** como comentário (`: ping\n\n`). nginx (`proxy_read_timeout` 60 s) e Cloudflare (100 s) derrubam conexão ociosa, e o comentário é ignorado pelo `EventSource`.
3. **Fecha no estado terminal** (`done`, `failed`). O stream não fica pendurado.
4. **Fecha no abort** (`req.signal`), quando o usuário sai da página: remove o listener e o intervalo. Sem isso, cada aba fechada vaza um listener.
5. Headers: `content-type: text/event-stream; charset=utf-8`, `cache-control: no-cache, no-transform` e `x-accel-buffering: no`. O último faz o nginx não bufferizar.
6. **Autenticação como em qualquer GET.** O `EventSource` não manda header customizado. Use cookie de sessão ou `fetch` com `ReadableStream` no cliente, e nunca token na query string, porque ela vai para o log do proxy.

## Route handler (Next)

```ts
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user } = await authenticate(req);
  const { id } = await params;
  const first = await getJob(user, id); // 404 se não for do usuário
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        cleanup();
        controller.close();
      };
      const send = (job: typeof first) => {
        if (closed) return;
        controller.enqueue(enc.encode(`event: job\ndata: ${JSON.stringify(job)}\n\n`));
        if (isTerminal(job)) close();
      };
      const off = subscribe(id, send); // emissor em memória (ou LISTEN/NOTIFY, abaixo)
      const ping = setInterval(() => !closed && controller.enqueue(enc.encode(': ping\n\n')), 25_000);
      const onAbort = () => close();
      req.signal.addEventListener('abort', onAbort);
      cleanup = () => {
        off();
        clearInterval(ping);
        req.signal.removeEventListener('abort', onAbort);
      };
      send(first);
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
  });
}
```

No NestJS, `@Sse()` devolve um `Observable<MessageEvent>` e valem as mesmas regras. O `@Sse()` não manda comentário, então o ping vira um evento `ping` que o cliente ignora:

```ts
@Sse('jobs/:id/events')
events(@Param('id') id: string): Observable<MessageEvent> {
  const updates$ = this.jobs.updates$(id); // emite o job a cada mudança, começando pelo atual
  const job$ = updates$.pipe(takeWhile((job) => !isTerminal(job), true), map((job) => ({ type: 'job', data: job })));
  const ping$ = interval(25_000).pipe(map(() => ({ type: 'ping', data: '' })), takeUntil(job$.pipe(last())));
  return merge(job$, ping$); // a desconexão do cliente cancela a inscrição
}
```

## De onde vêm as atualizações

- **Um processo só:** um `EventEmitter` em memória, que o worker chama a cada mudança de estado.
- **Vários processos:** o worker que muda o estado pode estar em outro container. Use `pg_notify('job_<id>', '')` na transação da mudança e um `LISTEN` no processo do SSE. Quando o NOTIFY chegar, releia a linha. Não confie no payload do NOTIFY, que tem limite de 8 KB e chega só depois do commit. Uma alternativa é o barramento que as Subscriptions já usam.
- Em qualquer caso, a fonte da verdade é a linha no banco. O evento só diz "olhe de novo".

## Teste

Abra o stream e leia até o evento terminal ou até um timeout explícito. O teste não termina com o stream aberto e um job ainda rodando (`pitfalls.md`).
