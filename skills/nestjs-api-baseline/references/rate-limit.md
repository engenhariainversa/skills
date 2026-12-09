# Rate limit em camadas

Assets: `assets/apps/backend/src/common/{app-throttler.guard,rate-limiter}.ts`, `src/app.throttle.spec.ts`, `assets/packages/session/src/client-ip.ts`.

Três camadas, cada uma com um papel:

1. **Borda** (nginx do proxy, `limit_req`): segura volume bruto antes do Node. Skill `docker-nginx-cloudflare-proxy`.
2. **`@nestjs/throttler` com baldes por público** (este arquivo): regra por pessoa, chave ou IP.
3. **Limiter de ação cara** em memória (`RateLimiter`): "10 gerações por hora", "1 formulário por minuto".

## Baldes

| Nome | Chave do balde | Padrão | Quem conta |
|---|---|---|---|
| `default` (anon) | IP real | 60/min | só anônimo |
| `user` | `user:<sub>` | 300/min | só logado (JWT verificado) |
| `apiKey` | `key:<sha256(chave)>` | 300/min | só chave de API |
| `ipStrict` | IP do socket | 6000/min (não segura sozinho) | todos, nunca pulado |

- **Cada balde serve um público** (`handleRequest`): logado não divide o 60/min do IP do escritório inteiro; chave não come o balde de quem está no painel.
- **Usuário só depois da assinatura verificada.** Um `sub` lido sem verificar deixaria qualquer um inventar um balde novo por requisição.
- **Chave pelo hash, sem banco.** Chave revogada ainda conta no próprio balde: tudo bem.
- **`ipStrict` existe para ser apertado.** N contas atrás de um IP valem N × 300 no balde de usuário; onde isso é um oráculo (checar disponibilidade de e-mail, cupom), aperte o `ipStrict` no resolver.

```ts
// app.module.ts
imports: [ThrottlerModule.forRoot(THROTTLERS), JwtModule.register({ secret: env.JWT_SECRET })],
providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],

// login: 5/min por IP
@Throttle({ [THROTTLER_ANON]: { limit: 5, ttl: 60_000 } })
@Mutation(() => LoginCodeSent)
requestLoginCode(...) {}
```

429 sai como `RATE_LIMITED` (código do catálogo), com `retryInSeconds` em `extensions` no GraphQL e `Retry-After` + `X-RateLimit-*` no REST (sem o sufixo de nome que a lib põe por padrão).

Subscription no WebSocket passa: não há request para contar. Quem limita o socket é o ticket (emitido por mutation com throttle), o número de sockets por usuário e o `maxPayload`.

## IP real

Atrás do proxy, o socket é o IP do nginx; atrás do Next, é o IP do container web. Ordem de confiança:

- **Requisição do navegador direto na API**: `app.set('trust proxy', 1)` (um salto, o nginx) e `req.ip`. Nunca `trust proxy: true`.
- **Requisição do servidor Next** (SSR, server action): `proxyFetch` manda `x-client-ip` + `x-internal-secret`. A API só aceita `x-client-ip` quando o segredo bate (`timingSafeEqual`), com até 64 chars. Sem segredo configurado, nada é confiado.
- **`x-forwarded-for` vindo do cliente é ignorado** pelo tracker. Qualquer um forja.

`INTERNAL_PROXY_SECRET` (≥ 16 chars, `openssl rand -hex 32`): o mesmo no backend e nos apps Next, só no env de servidor (nunca `NEXT_PUBLIC_`).

## Teste: política em todo controller

No HTTP o `ipStrict` é um balde só para todas as rotas (chaveado por nome + IP). Então todo controller REST usa a mesma política `@Throttle(REST_IP_THROTTLE)`, ou declara `@SkipThrottle({ ipStrict: true })` (webhook de entrada de provedor, que vem de poucos IPs fixos). `app.throttle.spec.ts` percorre o grafo de módulos (`reachableModules(AppModule)`) e reprova controller sem nenhum dos dois.

## Limiter em memória (`RateLimiter`)

Janela fixa por chave, relógio injetável, sweep quando passa de 10 mil chaves. Devolve `{ allowed, remaining, resetSeconds }` para montar os headers.

- **Processo único.** Com réplicas, cada uma conta sozinha e o limite multiplica. Aí o contador vai para Postgres (`INSERT ... ON CONFLICT DO UPDATE SET count = count + 1 RETURNING count`) ou Redis, mesma interface.
- Registre por `useFactory` com um token por uso. Classe `@Injectable` com default no construtor quebra o DI (`pitfalls.md`).
- Por quê janela fixa e não deslizante: O(1) por chave e dá `resetSeconds` direto para o `Retry-After`. A deslizante guarda um array de timestamps por chave; só vale quando a rajada na virada da janela importa.

```ts
providers: [{ provide: 'FORM_LIMITER', useFactory: () => new RateLimiter(5, 60_000) }],
// ...
const r = this.limiter.hit(`form:${ip}`);
if (!r.allowed) throw new AppError('RATE_LIMITED', { retryInSeconds: r.resetSeconds });
```

## Checklist

- [ ] `THROTTLERS` + `AppThrottlerGuard` como `APP_GUARD`.
- [ ] Login e reenvio de código apertados.
- [ ] `trust proxy` = número de saltos, nunca `true`.
- [ ] `INTERNAL_PROXY_SECRET` nos dois lados; `proxyFetch` em toda chamada servidor → API.
- [ ] `app.throttle.spec.ts` verde.
