# Testes do backend

Assets: `assets/apps/backend/src/{app.module.spec,schema.spec,app.throttle.spec}.ts`, `src/permissions/permissions.spec.ts`, `src/common/crypto.spec.ts`, `assets/apps/backend/test/`.

Os specs usam `describe/it/expect` globais: rodam no Jest (padrão do Nest) e no Vitest com `globals: true`. No Vitest, o Nest precisa do SWC (`unplugin-swc`) para emitir `emitDecoratorMetadata`; sem isso o DI recebe `undefined`.

## Dois configs

| Config | Arquivos | Banco | Quando |
|---|---|---|---|
| unitário | `src/**/*.spec.ts` | nenhum (URL falsa) | sempre, local e CI, sem Docker |
| e2e | `test/**/*.e2e-spec.ts` | Postgres real `<db>_test` | CI e compose |

Spec unitário não carrega o `globalSetup` do banco. O e2e roda em série (`maxWorkers: 1` / `fileParallelism: false`): todos dividem um banco.

## Smoke do DI (`app.module.spec.ts`)

Compila o `AppModule` inteiro com `PrismaService` trocado por `{}`. Pega no CI:

- provider faltando (`UnknownDependenciesException`), que no deploy derruba o container no boot;
- classe com parâmetro default no construtor (o DI ignora o default, `pitfalls.md`);
- **módulo órfão**: varre todo `*.module.ts` de `src/` e exige que `moduleRef.select(Modulo)` funcione. Módulo que ninguém importa passa no spec dele e não existe em produção.

O Prisma só conecta na primeira query, então o boot sem banco é seguro.

## Schema sem banco (`schema.spec.ts`)

`GraphQLSchemaFactory.create([...resolvers])` sobre o `GraphQLSchemaBuilderModule`: gera o SDL code-first sem subir o app. Pega `@Args` nullable sem `type`, enum não registrado, campo com tipo `Object`. Confira as assinaturas que o front usa com `toContain`.

Use a **mesma lista de resolvers** do `emit-schema` (exportada de um arquivo só). Um teste extra pode exigir que todo resolver da lista esteja num módulo alcançável do AppModule (`reachableModules`): pega o "está no schema mas não na API rodando".

## Guarda do banco de e2e

`test/db-url-guard.ts` + `test/setup-env.ts` (em `setupFiles`, roda antes de qualquer import):

- recusa se `DATABASE_URL_TEST` não existe, não termina em `_test` ou aponta para o mesmo banco da `DATABASE_URL`;
- copia a URL de teste para `DATABASE_URL` antes de o Prisma ser importado;
- define os segredos de teste, desliga todo `*_CRON_ENABLED`, apaga `SMTP_URL`.

O e2e faz `TRUNCATE` em tudo: apontar para o dev apaga o dev.

O banco `<db>_test` nasce no init do Postgres de dev (`docker/postgres/01-test-db.sql` com `CREATE DATABASE <db>_test;` montado em `/docker-entrypoint-initdb.d/`). O `globalSetup` roda `prisma migrate deploy` contra ele (e o seed, se o teste depende dele).

## TestApp (`test/test-app.ts`)

```ts
let t: TestApp;
beforeAll(async () => { t = await TestApp.create([], [{ provide: MAILER, useValue: mailer }]); });
beforeEach(() => t.truncateAll());
afterAll(() => t.close());

it('código errado conta tentativa', async () => {
  await t.graphql(`mutation { requestLoginCode(email: "a@example.com") { resendAvailableInSeconds } }`);
  const r = await t.graphql(`mutation { verifyLoginCode(email: "a@example.com", code: "000000") { accessToken } }`);
  expect(errorCode(r)).toBe('CODE_INVALID');
});
```

- `listen(0, '127.0.0.1')` + `fetch` nativo, sem supertest: o teste fala HTTP de verdade, como um cliente (headers, CORS, filtros, throttle).
- `connection: close` evita socket pendurado segurando o Jest.
- `extraModules` aceita um módulo-sonda só de teste (resolver com `@Can('x')` para exercitar o guard sem depender de feature real).
- `overrides` troca porta por fake: `MAILER`, `IDENTITY_VERIFIER`, o `fetch` do adapter.
- `t.rest(method, path, body, { token, ip })` para controller REST: `ip` vai em `x-client-ip` com o segredo interno (o `setup-env.ts` define `INTERNAL_PROXY_SECRET`), então cada caso ganha o próprio balde no throttle por IP.

## fakeFetch (`test/fake-fetch.ts`)

Adapter de provedor recebe `fetch` por injeção. No teste, `fakeFetch([{ status: 200, body: {...} }])` responde em ordem e grava cada chamada (`calls[0].headers.get('authorization')`). Fila vazia lança "chamada inesperada": aparece como erro, não como timeout. `failingFetch()` simula rede fora (para testar o 503 + `Retry-After`).

Fixtures de provedor são escritas à mão a partir da documentação, nunca copiadas de payload real (dado pessoal no repo).

## Testes de segurança que esta base exige

- [ ] `app.module.spec.ts` e `schema.spec.ts` no `test` unitário.
- [ ] `http-status.spec.ts`: nenhum 502/504.
- [ ] `permissions.spec.ts`: matrizes do app e de staff à mão; mutation do app com `@Can`, de staff com `@StaffCan`, nenhum resolver mistura.
- [ ] `realm.spec.ts`: token do app recusado no staff e vice-versa, inclusive JWT com o segredo de um e o `aud` do outro.
- [ ] `google-oidc.spec.ts` e `code-challenges.spec.ts`: nonce, emissor, PKCE do fake; MFA só com challenge, LOGIN ≠ MFA, corrida, trava, teto por hora.
- [ ] `app.throttle.spec.ts`: política em todo controller REST.
- [ ] `crypto.spec.ts`: AAD errado falha; rotação idempotente.
- [ ] `redirect.spec.ts` do `@repo/session`: `safeNext` recusa `//`, `/\`, `/.//`.
- [ ] e2e com `AUTH_GOOGLE_FAKE=1` (já no `setup-env.ts`): Google → código (Mailpit ou mailer fake) → sessão, no app e no staff; staff sem convite recusado; aparelho confiável pula o código só no app.
- [ ] `setup-token.spec.ts` (tempo constante, token do env nunca no log, gerado impresso uma vez, papel do primeiro admin com `staff.manage`) e `test/setup.e2e-spec.ts`: status `true` → `false`; token errado 401; e-mail fora da lista 403; cinco POST simultâneos criam exatamente um admin; 410 `SETUP_CLOSED` depois, mesmo com o token certo; 6ª tentativa no minuto 429; `db:seed` não cria staff. No `@repo/session`, `setup-gate.spec.ts`; no admin, o teste do middleware nos dois estados (skill `spa-app-shell`).
- [ ] e2e: corrida no consumo do código; reuso do refresh derruba a família; reset com e-mail inexistente devolve `true`; isolamento entre tenants com `NOT_FOUND`; papel × resolver do mais fraco ao mais forte.

Teste que dispara trabalho assíncrono (e-mail, job, evento) espera o efeito terminar antes de sair; senão o próximo teste trunca a tabela com o job ainda escrevendo.
