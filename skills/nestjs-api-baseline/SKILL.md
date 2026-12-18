---
name: nestjs-api-baseline
description: Base de segurança e infraestrutura de um backend NestJS (GraphQL + REST, Prisma, Postgres) e da sessão web no Next.js. Todo projeto nasce com login Google (OIDC com PKCE e nonce, verificado no servidor) + MFA por código de e-mail, com usuários do produto (app, m., mobile) separados da equipe do CMS/admin (tabelas, segredo JWT, audiência, cookies, guards e permissões próprios) e com o primeiro acesso por /setup (primeiro admin criado com um SETUP_TOKEN de uso único, transação contra corrida, fechado para sempre depois). Cobre também refresh token com rotação por família e detecção de reuso, sessão no Next com single-flight e safeNext, chaves de API só com hash, rate limit em camadas, catálogo de erros (nunca 502/504), segredos cifrados com rotação, env validado por zod, e-mail com SMTP opcional, upload por magic bytes e testes de DI e schema. Use sempre que o usuário pedir "login", "autenticação", "MFA", "2FA", "login com Google", "admin", "CMS", "usuários da equipe", "primeiro admin", "primeiro acesso", "/setup", "refresh token", "sessão", "chave de API", "permissões/papéis", "rate limit", "upload", "e-mail transacional", "validar env", ou ao subir o primeiro backend NestJS de um projeto.
---

# Base de segurança e infraestrutura do backend NestJS

Destilado de backends NestJS em produção. Cada regra aqui nasceu de um incidente, uma revisão de segurança ou uma queda de deploy. Pressupõe o monorepo da skill `monorepo-setup` (`apps/backend`, `@repo/database`, Next em `apps/<app>`).

## Quando usar

- Primeiro backend do projeto: siga a ordem abaixo antes da primeira feature.
- Backend existente: use a tabela de references para o tema pedido e confira os testes do passo 9.

## Passo a passo (ordem de prioridade)

### 1. Env e erros (dia 1)

- Copie `assets/apps/backend/src/config/env.ts` e `scripts/codegen-env.ts`. O app falha no boot com o nome da variável errada, nunca com o valor. Codegen roda sem `.env`.
- Copie o catálogo `assets/packages/api-contract/src/errors/` para o pacote compartilhado e `src/common/{errors,problem.filter,request-id.middleware}.ts`. Ligue `formatError: formatGraphQLError` no GraphQLModule e o `RequestIdMiddleware` para todas as rotas.
- Regra: a API devolve **código**, nunca frase. O front traduz, com teste de catálogo. Nenhum código mapeia para 502/504. Detalhes: `references/errors.md`.

### 2. Autenticação (padrão: Google + MFA por e-mail, app e staff separados)

- **Duas populações**: `app` (quem usa o produto: web, m., mobile) e `staff` (quem opera: CMS, admin). Tabelas, segredo JWT (`JWT_SECRET` × `STAFF_JWT_SECRET`), `aud`, cookies, guards e matriz de permissões separados. Nenhum token de um lado abre o outro. `src/auth/realm.ts`.
- **Login**: Google verificado no servidor (`src/auth/google-oidc.ts`: web com PKCE + state + nonce, mobile com id_token do SDK) e, em seguida, **código por e-mail** (`src/auth/code-challenges.ts`). Staff: sempre os dois. App: código em aparelho novo (`APP_MFA=new-device`, "confiar neste aparelho" por 30 dias) e "entrar só com e-mail" para quem não tem Google (`APP_EMAIL_LOGIN`).
- **Staff** (`src/staff-auth/`): entra só por convite, sessão de 12 h, `StaffGuard` relê o membro a cada request, `@StaffCan` sobre `STAFF_PERMISSIONS`, auditoria própria (`staff-audit.ts`, `StaffAuditLog`).
- **Primeiro acesso** (`src/setup/`): deploy novo, equipe vazia → o admin manda tudo para `/setup`, onde se cria o primeiro admin com o `SETUP_TOKEN` (do env, ou gerado no boot e impresso uma vez no log), nome e e-mail (na allowlist `STAFF_BOOTSTRAP_EMAILS`, se houver). `GET /setup/status` + `POST /setup` com throttle, token em tempo constante, transação com lock e marca única `StaffSetup`; depois, 410 para sempre. Nenhum seed cria admin.
- Models em `assets/packages/database/prisma/models/{auth,staff}.prisma`. Access JWT curto com `aud` e `kind`; refresh opaco, só o hash no banco, rotação a cada uso, família por login, reuso derruba a família.
- Google falso para dev e e2e (`AUTH_GOOGLE_FAKE=1`, recusado em produção): o fluxo inteiro roda sem conta Google.
- Detalhes, vínculo da conta, regras do admin, primeiro acesso e variantes (inclusive login de staff por senha): `references/auth.md`.

### 3. Sessão web no Next

- Copie `assets/packages/session/` como `@repo/session`. Rotação só em route handler e server action, single-flight por token, `safeNext` em todo `?next=`, `Location` relativo. Rotas do Google e tela do código com `@repo/session/oauth`. CMS/admin com prefixo `<app>_staff` e os prazos de staff. `references/web-session.md`.

### 4. Permissões e isolamento

- `src/permissions/`: tabela única `PERMISSIONS`, `@Can()` em toda mutation do app; `STAFF_PERMISSIONS` e `@StaffCan()` em toda mutation de staff. O teste estático reprova mutation sem a permissão da sua população e resolver que mistura as duas. Recurso de outro tenant responde `NOT_FOUND`. `references/api-keys-and-permissions.md`.

### 5. Rate limit

- `ThrottlerModule.forRoot(THROTTLERS)` + `AppThrottlerGuard` como `APP_GUARD`. Login apertado por `@Throttle`. Next repassa o IP com `proxyFetch`. Teste exige política em todo controller REST. `references/rate-limit.md`.

### 6. Segredos em repouso

- Credencial de terceiro no banco só cifrada: `src/common/crypto.ts` (AES-256-GCM, anel versionado, AAD = id da linha) e `scripts/rotate-secrets.ts`. `references/secrets.md`.

### 7. E-mail

- `src/mail/`: porta `Mailer`, SMTP opcional (sem SMTP só loga e nada quebra), templates puros com `escapeHtml`, Mailpit no compose de dev. `references/mail.md`.

### 8. API pública, upload, auditoria, cron (quando a feature pedir)

- Chaves de API: `src/api-keys/`. Upload e imagens: `src/files/`, `src/storage/`, `src/media/` e `references/uploads.md`. Auditoria e cron: `references/config-and-ops.md`.

### 9. Testes que seguram a base

- `src/app.module.spec.ts` (DI compila sem banco; módulo órfão reprova), `src/schema.spec.ts` (schema sem banco), `src/app.throttle.spec.ts`, `src/permissions/permissions.spec.ts`, `src/auth/{realm,google-oidc,code-challenges}.spec.ts` (populações isoladas, PKCE e nonce, MFA), `src/setup/setup-token.spec.ts` e `test/setup.e2e-spec.ts` (primeiro acesso), `test/{db-url-guard,setup-env,test-app,fake-fetch}.ts`. `references/testing.md`.

Antes de cada um: leia `references/pitfalls.md` (DI do Nest, `@Global`, `@Args` nullable, WebSocket de 100 MiB).

## Ligações no AppModule e no main.ts

```ts
// app.module.ts (além do que a skill monorepo-setup já traz)
@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({ /* ... */ formatError: (f) => formatGraphQLError(f), includeStacktraceInErrorResponses: false }),
    ThrottlerModule.forRoot(THROTTLERS),
    ScheduleModule.forRoot(),
    PrismaModule, MailModule, AuthModule, StaffAuthModule, SetupModule, /* features */
  ],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }, SocketLimits],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}

// main.ts
const app = await NestFactory.create<NestExpressApplication>(AppModule);
app.set('trust proxy', 1);              // um salto: o nginx do proxy
app.useBodyParser('json', { limit: '1mb' });
```

O `ProblemFilter` vai com `@UseFilters(ProblemFilter)` nos controllers REST (ou global, se a API for só REST).

## Mapa das references

| Arquivo | Cobre |
|---|---|
| `references/auth.md` | populações app × staff, Google (PKCE, nonce, vínculo), MFA por e-mail, aparelho confiável, convite e regras do admin, primeiro acesso (`/setup`), código por e-mail, refresh com família, links de uso único, mobile, variante de cookie da API, ticket de tempo real |
| `references/web-session.md` | `@repo/session`: cookies, single-flight, rota de refresh, `ensureFreshSession`, rotas do Google e tela do código, app de staff, portão do `/setup`, `safeNext`, `Location` relativo, middleware |
| `references/api-keys-and-permissions.md` | chave com prefixo tipado, hash, exibição, escopos, chave publicável por Origin; matriz de permissões, `@Can`, testes, multi-tenant |
| `references/rate-limit.md` | baldes anônimo/usuário/chave/ipStrict, IP real com segredo interno, teste de política, limiter em memória |
| `references/errors.md` | catálogo, status, problem+json, formatError, 422 vs 503, Retry-After, X-Request-Id, teste de tradução no front |
| `references/secrets.md` | envelope `v{n}.iv.tag.ct`, AAD, anel de chaves, rotação passo a passo, máscara |
| `references/mail.md` | porta Mailer, SMTP opcional, LogMailer, templates puros, Mailpit |
| `references/uploads.md` | multipart REST, magic bytes, limite em duas camadas = nginx, storage sem traversal, download com Bearer, sharp |
| `references/config-and-ops.md` | env com zod, preload de codegen, cron com interruptor, auditoria sanitizada |
| `references/testing.md` | smoke do DI, schema sem banco, guarda do banco `_test`, TestApp, fakeFetch, matriz papel × resolver |
| `references/pitfalls.md` | Sintoma → Causa → Regra dos erros que já derrubaram deploy |

## Regras que valem para tudo

- **Duas populações, nada compartilhado**: usuário do produto e membro da equipe nunca dividem tabela, segredo de token, cookie, guard ou papel. Admin não é um papel do `User`.
- **Só o hash no banco** para todo segredo que a API gera (código, challenge, aparelho, refresh, link, chave). Segredo de terceiro que a API precisa usar de volta: cifrado (passo 6).
- **Consumo atômico** por `updateMany` com o campo de estado no `where` (`consumedAt: null`, `revokedAt: null`, `usedAt: null`) e `count === 1`. Nunca "lê, confere, grava".
- **Comparação em tempo constante** (`timingSafeEqual`) para hash e segredo compartilhado, com tamanho conferido antes.
- **Resposta que não vaza existência**: e-mail desconhecido, token inválido, recurso de outro tenant respondem igual ao caso "não existe".
- **Log sem segredo**: erro inesperado loga classe e código, nunca a mensagem de terceiro (pode ecoar token, corpo ou SQL).
- **Porta + fake** para todo provedor externo (e-mail, identidade, HTTP): produção injeta o real, teste injeta o fake por `overrideProvider`.

## Próximos passos

- Webhooks de entrada e saída, `Idempotency-Key` em POST e fila de jobs no Postgres ficam fora desta skill.
- Nginx com `client_max_body_size` e rate limit na borda: skill `docker-nginx-cloudflare-proxy`.
- Cliente mobile com refresh single-flight: skill `react-native-mobile-app`.
