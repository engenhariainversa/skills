import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { NextResponse, type NextRequest } from 'next/server';
import { cache } from 'react';
import { cookieNames, isAccessTokenExpiring, sessionCookieOptions, type CookieNames } from './cookies';
import { redirectToPath, safeNext } from './redirect';
import { singleFlight, type SessionTokens } from './refresh';

export const REFRESH_ROUTE = '/api/session/refresh';

/** Trava de laço: quantas rotações um navegador encadeia em `ATTEMPT_WINDOW_S`. */
const MAX_ATTEMPTS = 2;
const ATTEMPT_WINDOW_S = 30;

/**
 * Erro que `rotate`/`loadUser` lançam: `network` = API fora (mantém os cookies, tenta depois);
 * `unauthenticated` = a API recusou o token (derruba a sessão).
 */
export class SessionApiError extends Error {
  constructor(readonly kind: 'network' | 'unauthenticated') {
    super(kind);
  }
}

export interface SessionConfig<TUser> {
  /** Prefixo dos cookies deste app: `<app>` no produto, `<app>_staff` no CMS/admin. */
  cookiePrefix: string;
  /** Prazos dos cookies = prazos da população na API. Staff: `{ access: 600, refresh: 43200 }`. */
  ttl?: { access?: number; refresh?: number };
  loginPath: string;
  defaultNext: string;
  /** Chama a mutation/rota de refresh da API (use `proxyFetch`). */
  rotate(refreshToken: string): Promise<SessionTokens>;
  /** `me` com o access token; `null` = este token não abre sessão aqui. */
  loadUser(accessToken: string): Promise<TUser | null>;
}

export function refreshRedirectUrl(nextPath: string, opts: { force?: boolean } = {}): string {
  const params = new URLSearchParams({ next: nextPath });
  if (opts.force) params.set('force', '1');
  return `${REFRESH_ROUTE}?${params.toString()}`;
}

/**
 * Sessão web do Next sobre a API com refresh rotativo.
 *
 * Regra central: server component NÃO escreve cookie, então nunca rotaciona (uma rotação que
 * não dá para gravar deixa o navegador com um refresh já revogado e o próximo uso derruba a
 * família). Rotação acontece só em dois lugares:
 *   - `refreshRoute` (GET /api/session/refresh?next=), para onde o server component redireciona;
 *   - `ensureFreshSession()`, no começo de server action / route handler.
 * Os dois passam pelo mesmo single-flight por token.
 */
export function createSession<TUser>(config: SessionConfig<TUser>) {
  const names: CookieNames = cookieNames(config.cookiePrefix);
  // O ÚNICO lugar em que o servidor web manda um refresh token para a API.
  const refreshOnce = singleFlight((token) => config.rotate(token));

  async function readSessionCookies() {
    const jar = await cookies();
    return { accessToken: jar.get(names.access)?.value || null, refreshToken: jar.get(names.refresh)?.value || null };
  }

  /** Só server action / route handler (o Next proíbe escrita de cookie fora deles). */
  async function setSessionCookies(tokens: SessionTokens) {
    const jar = await cookies();
    jar.set(names.access, tokens.accessToken, sessionCookieOptions('access', config.ttl));
    jar.set(names.refresh, tokens.refreshToken, sessionCookieOptions('refresh', config.ttl));
  }

  async function clearSessionCookies() {
    const jar = await cookies();
    jar.delete(names.access);
    jar.delete(names.refresh);
    jar.delete(names.rf);
  }

  /** Server action / route handler: garante access token válido antes de chamar a API. */
  async function ensureFreshSession(): Promise<string | null> {
    const { accessToken, refreshToken } = await readSessionCookies();
    if (!refreshToken) return null;
    if (accessToken && !isAccessTokenExpiring(accessToken)) return accessToken;
    try {
      const fresh = await refreshOnce(refreshToken);
      await setSessionCookies(fresh);
      return fresh.accessToken;
    } catch (err) {
      if (err instanceof SessionApiError && err.kind === 'network') throw err;
      await clearSessionCookies();
      return null;
    }
  }

  /** Um `loadUser` por request e token: layout e página dividem a resposta. */
  const fetchUser = cache((accessToken: string) => config.loadUser(accessToken));

  /**
   * Server component (página). Nunca escreve cookie: token ausente/vencendo, ou recusado pela
   * API, redireciona (relativo) para a rota de refresh, que volta para `nextPath`.
   */
  async function getSessionUser(nextPath: string = config.defaultNext): Promise<TUser | null> {
    const { accessToken, refreshToken } = await readSessionCookies();
    if (!refreshToken) return null;
    if (!accessToken || isAccessTokenExpiring(accessToken)) redirect(refreshRedirectUrl(nextPath));
    try {
      return await fetchUser(accessToken);
    } catch (err) {
      if (!(err instanceof SessionApiError && err.kind === 'unauthenticated')) throw err;
    }
    // Token não vencido foi recusado: força uma rotação (a rota limpa a sessão se falhar).
    redirect(refreshRedirectUrl(nextPath, { force: true }));
  }

  function signedOut(): NextResponse {
    const res = redirectToPath(config.loginPath);
    for (const name of [names.access, names.refresh, names.rf]) res.cookies.delete(name);
    return res;
  }

  /** Corpo de `app/api/session/refresh/route.ts`: `export const GET = session.refreshRoute`. */
  async function refreshRoute(req: NextRequest): Promise<NextResponse> {
    const next = safeNext(req.nextUrl.searchParams.get('next'), config.defaultNext);
    const force = req.nextUrl.searchParams.get('force') === '1';
    const accessToken = req.cookies.get(names.access)?.value ?? '';
    const refreshToken = req.cookies.get(names.refresh)?.value ?? '';
    const attempts = Number(req.cookies.get(names.rf)?.value ?? 0);

    if (!refreshToken) return signedOut();
    // Contador não numérico (NaN) não pode pular a trava.
    if (!Number.isFinite(attempts) || attempts >= MAX_ATTEMPTS) return signedOut();
    // Outra requisição deste navegador já rotacionou: nada a fazer.
    if (!force && accessToken && !isAccessTokenExpiring(accessToken)) return redirectToPath(next);

    try {
      const fresh = await refreshOnce(refreshToken);
      const res = redirectToPath(next);
      res.cookies.set(names.access, fresh.accessToken, sessionCookieOptions('access', config.ttl));
      res.cookies.set(names.refresh, fresh.refreshToken, sessionCookieOptions('refresh', config.ttl));
      res.cookies.set(names.rf, String(attempts + 1), { ...sessionCookieOptions('access'), maxAge: ATTEMPT_WINDOW_S });
      return res;
    } catch (err) {
      if (err instanceof SessionApiError && err.kind === 'network') {
        // 503 + Retry-After, nunca 502: o proxy troca 502 pela página dele.
        return new NextResponse('Não foi possível falar com a API. Tente de novo em instantes.', {
          status: 503,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '5' },
        });
      }
      return signedOut();
    }
  }

  return { cookieNames: names, readSessionCookies, setSessionCookies, clearSessionCookies, ensureFreshSession, getSessionUser, refreshRoute };
}
