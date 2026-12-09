# Sessão web no Next.js (`@repo/session`)

Assets: `assets/packages/session/src/`. Pacote fonte (só Next consome): `transpilePackages: ['@repo/session']`.

Exports sugeridos no `package.json`:

```json
{
  "name": "@repo/session",
  "exports": {
    ".": "./src/index.ts",
    "./cookies": "./src/cookies.ts",
    "./redirect": "./src/redirect.ts"
  }
}
```

O middleware (edge) importa só `@repo/session/cookies` e `@repo/session/redirect`: o `index` puxa `server-only` e `next/headers`.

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

`<prefixo>_access` e `<prefixo>_refresh`: `HttpOnly`, `SameSite=Lax`, `Secure` em produção, `Path=/`, sem `Domain`. `maxAge` = TTL do token na API. Um prefixo por app: dois apps no mesmo domínio não pisam um no outro.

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
