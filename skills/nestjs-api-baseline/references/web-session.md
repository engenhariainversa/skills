# Sessão web no Next.js (`@repo/session`)

Assets: `assets/packages/session/src/`. Pacote fonte (só Next consome): `transpilePackages: ['@repo/session']`.

Exports sugeridos no `package.json`:

```json
{
  "name": "@repo/session",
  "exports": {
    ".": "./src/index.ts",
    "./cookies": "./src/cookies.ts",
    "./redirect": "./src/redirect.ts",
    "./oauth": "./src/oauth.ts",
    "./setup-gate": "./src/setup-gate.ts"
  }
}
```

O middleware (edge) importa só `@repo/session/cookies`, `@repo/session/redirect` e `@repo/session/setup-gate`: o `index` puxa `server-only` e `next/headers`.

## Onde cada coisa pode acontecer

| Contexto | Lê cookie | Escreve cookie | Rotaciona |
|---|---|---|---|
| Middleware | sim | sim | **não** (só checa se existe `<prefixo>_refresh`) |
| Server component (page, layout) | sim | **não** | **não**: redireciona para a rota de refresh |
| Route handler `/api/session/refresh` | sim | sim | sim, via single-flight |
| Server action / outro route handler | sim | sim | sim, via `ensureFreshSession()` |

Por quê: o Next proíbe escrever cookie em server component. Uma rotação que não dá para gravar deixa o navegador com um refresh já revogado; o próximo uso é reuso e a API derruba a família. Logout surpresa, difícil de reproduzir.

## Montagem no app

```ts
// apps/<app>/lib/session.ts
import { createSession, proxyFetch, apiUrl, SessionApiError } from '@repo/session';

async function call<T>(query: string, variables: object, token?: string): Promise<T> {
  let res: Response;
  try {
    res = await proxyFetch()(apiUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ query, variables }),
      cache: 'no-store',
    });
  } catch {
    throw new SessionApiError('network');
  }
  const json = (await res.json()) as { data?: T; errors?: { extensions?: { code?: string } }[] };
  if (json.errors?.some((e) => e.extensions?.code === 'UNAUTHENTICATED')) throw new SessionApiError('unauthenticated');
  if (!json.data) throw new Error('resposta sem data');
  return json.data;
}

export const session = createSession({
  cookiePrefix: '<app>',
  loginPath: '/entrar',
  defaultNext: '/',
  rotate: async (refreshToken) =>
    (await call<{ refreshSession: { accessToken: string; refreshToken: string } }>(
      'mutation ($t: String!) { refreshSession(refreshToken: $t) { accessToken refreshToken } }', { t: refreshToken },
    )).refreshSession,
  loadUser: async (token) => (await call<{ me: { id: string; name: string } | null }>('{ me { id name } }', {}, token)).me,
});
```

```ts
// apps/<app>/app/api/session/refresh/route.ts
import { session } from '@/lib/session';
export const GET = session.refreshRoute;
```

```ts
// página
const user = await session.getSessionUser('/pedidos');
if (!user) redirect('/entrar?next=/pedidos');
```

```ts
// server action
'use server';
const token = await session.ensureFreshSession();
if (!token) redirect('/entrar');
```

No login (server action que chama `verifyLoginCode`): `session.setSessionCookies(tokens)` e `redirect(safeNext(next, '/'))`.

## Login com Google + código (MFA)

Rotas do app (as mesmas no CMS/admin, com o prefixo e as mutations `staff*`):

```ts
// apps/<app>/app/auth/google/route.ts
import { startGoogleLogin } from '@repo/session/oauth';
export const GET = (req: NextRequest) =>
  startGoogleLogin(req, {
    cookiePrefix: '<app>',
    clientId: process.env.GOOGLE_CLIENT_ID!,
    redirectUri: `${process.env.APP_URL}/auth/google/callback`,
    defaultNext: '/',
    authorizeUrl: process.env.AUTH_GOOGLE_FAKE === '1' ? `${process.env.API_URL}/auth/google/fake` : undefined,
  });
```

```ts
// apps/<app>/app/auth/google/callback/route.ts
import { readGoogleCallback, readTrustedDevice, redirectToPath, setMfaChallenge } from '@repo/session';
import { session, signInWithGoogle } from '@/lib/session';

export async function GET(req: NextRequest) {
  const cb = await readGoogleCallback(req, '<app>');
  if (!cb.ok) return redirectToPath(`/entrar?error=${cb.error}`);
  let result;
  try {
    result = await signInWithGoogle({
      code: cb.code, codeVerifier: cb.codeVerifier, nonce: cb.nonce,
      redirectUri: `${process.env.APP_URL}/auth/google/callback`,
      deviceToken: await readTrustedDevice('<app>'),
    });
  } catch (err) {
    return redirectToPath(`/entrar?error=${codeOf(err)}`); // OAUTH_ACCOUNT_CONFLICT, STAFF_NOT_INVITED...
  }
  if (result.mfa) {
    await setMfaChallenge('<app>', result.mfa.challengeToken, cb.next);
    return redirectToPath(`/entrar/codigo?para=${encodeURIComponent(result.mfa.emailHint)}`);
  }
  await session.setSessionCookies(result.session);
  return redirectToPath(cb.next);
}
```

```ts
// apps/<app>/app/entrar/codigo/actions.ts
'use server';
export async function verifyCode(_: State, form: FormData): Promise<State> {
  const pending = await readMfaChallenge('<app>');
  if (!pending) redirect('/entrar?error=CODE_EXPIRED');
  const tokens = await verifyMfaCode(pending.challengeToken, String(form.get('code')), form.get('trust') === 'on');
  // erro → { error: código } e a tela mostra attemptsLeft / CODE_LOCKED
  await session.setSessionCookies(tokens);
  if (tokens.trustedDeviceToken) await setTrustedDevice('<app>', tokens.trustedDeviceToken);
  await clearMfaChallenge('<app>');
  redirect(safeNext(pending.next, '/'));
}
```

- O challenge vai num cookie HttpOnly (`<prefixo>_mfa`, 10 min), nunca na URL. A tela mostra só o `emailHint` (`a••@dominio`).
- "Reenviar código" chama `resendMfaCode(challenge)` e regrava o cookie com o challenge novo.
- O cookie `<prefixo>_device` sobrevive ao logout de propósito (é o aparelho, não a sessão). "Esquecer este aparelho" no perfil apaga o cookie e chama `revokeTrustedDevices`.
- Tela de login do app: botão "Continuar com Google" (`<a href="/auth/google?next=...">`, nunca `next/link`: é rota de servidor) e, com `APP_EMAIL_LOGIN`, "Entrar com e-mail". Tela do staff: só o Google.

## App de staff (CMS/admin): outra população, outra sessão

```ts
// apps/cms/lib/session.ts
export const session = createSession({
  cookiePrefix: '<app>_staff',
  ttl: { access: 10 * 60, refresh: 12 * 60 * 60 },   // = REALMS.staff na API
  loginPath: '/entrar',
  defaultNext: '/',
  rotate: async (t) => (await call('mutation ($t: String!) { staffRefreshSession(refreshToken: $t) { accessToken refreshToken } }', { t })).staffRefreshSession,
  loadUser: async (token) => (await call('{ staffMe { id email role permissions } }', {}, token)).staffMe,
});
```

- Mutations e queries `staff*` só; o CMS nunca chama `me`, `refreshSession` ou `verifyLoginCode` do app.
- CMS e app em hosts diferentes (`cms.<dominio>`, `app.<dominio>`), cookies sem `Domain`: nem o navegador manda um para o outro. Mesmo host (rotas `/admin`)? O prefixo diferente evita colisão, e o segredo separado na API garante que um cookie copiado de um lado não abre o outro.
- `loadUser` devolve `null` para membro desativado (o `StaffGuard` relê o banco) e a página manda para `/sem-acesso`.

### Primeiro acesso no app de staff (`setup-gate.ts`)

O middleware do admin consulta `GET /setup/status` antes de olhar a sessão:

```ts
const setupStatus = createSetupStatus({ url: `${process.env.API_URL}/setup/status` }); // cache por processo
const target = setupRedirect(req.nextUrl.pathname, await setupStatus(), { loginPath: '/login' });
if (target) return NextResponse.redirect(new URL(target, req.nextUrl));
```

- Setup pendente: toda rota vai para `/setup` (inclusive login e callback do Google). Setup feito: `/setup` vai para o `loginPath` do `createSession`.
- Cache: `done` para sempre (setup não reabre), `required` por 5 s, erro sem cache e sem redirect (`unknown`).
- A página `/setup` confere de novo no servidor e o form chama `POST /setup` por server action com `proxyFetch` (IP real para o throttle e a auditoria). O token nunca volta no estado do form.
- Telas, middleware completo e teste: skill `spa-app-shell`, `assets/admin/`. Regras da API: `auth.md`, *Primeiro acesso*.

## Single-flight (`refresh.ts`)

Um `Map<refreshToken, Promise>` por processo. Duas requisições com o mesmo token (duas abas, prefetch + navegação, layout + página) dividem uma chamada. O resultado fica 30 s para quem chegar atrasado com o token velho. Falha é esquecida na hora.

Com várias réplicas do Next, cada uma tem o seu mapa: sticky session no proxy, ou aceite o relogin raro.

## Trava de laço

Rota de refresh grava `<prefixo>_rf` (contador, 30 s). Mais de 2 rotações seguidas na janela → sai da sessão. Contador não numérico também sai (NaN não pode pular a trava).

## `safeNext` (anti open redirect)

Todo `?next=` passa por `safeNext(valor, fallback)`:

- aceita só `/caminho` do mesmo site;
- recusa `//host`, `/\host`, URL absoluta, `javascript:`;
- normaliza com `new URL(valor, origem-falsa)` e **confere de novo**: `/.//evil.com` vira `//evil.com` depois de resolver os dot-segments.

Teste em `redirect.spec.ts`. Use o mesmo helper no backend quando ele monta redirect (callback de OAuth).

## `Location` relativo (`redirectToPath`)

Route handler nunca monta redirect com `new URL(path, req.url)`. No standalone com `HOSTNAME=0.0.0.0` atrás do proxy, `req.url` é `http://0.0.0.0:<porta>/...` e o navegador vai para `https://0.0.0.0`. `Location: /caminho` relativo é válido (RFC 9110) e o navegador resolve contra a URL pública.

## IP real para o rate limit

Server component e server action falam com a API de um IP só (o do container). `proxyFetch` repassa o IP do navegador em `x-client-ip` e o segredo em `x-internal-secret` (`INTERNAL_PROXY_SECRET`, o mesmo nos dois lados). Detalhes em `rate-limit.md`.

## Cookies

`<prefixo>_access` e `<prefixo>_refresh`: `HttpOnly`, `SameSite=Lax`, `Secure` em produção, `Path=/`, sem `Domain`. `maxAge` = TTL do token na API (`ttl` no `createSession`). Um prefixo por app: dois apps no mesmo domínio não pisam um no outro. Além deles: `<prefixo>_oauth` (state/PKCE/nonce, path `/auth/google`, 10 min), `<prefixo>_mfa` (challenge, 10 min) e, só no app, `<prefixo>_device` (aparelho confiável, 30 dias).

## Middleware

```ts
import { hasSessionCookie } from '@repo/session/cookies';
export function middleware(req: NextRequest) {
  if (!hasSessionCookie(req, '<app>') && req.nextUrl.pathname.startsWith('/painel')) {
    const next = encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search);
    return NextResponse.redirect(new URL(`/entrar?next=${next}`, req.nextUrl));
  }
}
```

O middleware só evita piscar a tela. Quem decide é a página (`getSessionUser`) e, no fim, a API.
