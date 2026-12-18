import { NextResponse, type NextRequest } from 'next/server';
import { hasSessionCookie } from '@repo/session/cookies';
import { createSetupStatus, setupRedirect, type SetupState } from '@repo/session/setup-gate';

/** O mesmo `loginPath` do `createSession` do admin. */
const LOGIN_PATH = '/login';
const COOKIE_PREFIX = '<app>_staff';
/** Rotas abertas sem sessão (fora do shell). */
const PUBLIC_PATHS = [LOGIN_PATH, '/auth/', '/setup', '/sem-acesso'];

/**
 * Middleware do app de staff (CMS/admin), em duas etapas:
 * 1. Primeiro acesso: sem ninguém na equipe, toda rota vai para /setup; com o setup feito,
 *    /setup vai para o login. O estado vem de `GET /setup/status`, com cache por processo.
 * 2. Sessão: sem cookie de staff, rota do painel vai para o login com `?next=`.
 *
 * Só evita piscar a tela. Quem decide é a página (`getSessionUser`) e, no fim, a API: o POST /setup
 * exige o token mesmo que alguém pule este middleware.
 */
export function setupMiddleware(setupStatus: () => Promise<SetupState>) {
  return async function middleware(req: NextRequest) {
    const { pathname, search } = req.nextUrl;

    const target = setupRedirect(pathname, await setupStatus(), { loginPath: LOGIN_PATH });
    if (target) return NextResponse.redirect(new URL(target, req.nextUrl));

    const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p.endsWith('/') ? p : `${p}/`));
    if (!isPublic && !hasSessionCookie(req, COOKIE_PREFIX)) {
      const next = encodeURIComponent(pathname + search);
      return NextResponse.redirect(new URL(`${LOGIN_PATH}?next=${next}`, req.nextUrl));
    }
    return NextResponse.next();
  };
}

export const middleware = setupMiddleware(
  createSetupStatus({ url: `${process.env.API_URL || process.env.NEXT_PUBLIC_API_URL}/setup/status` }),
);

/** Fora: arquivos estáticos e ícones. O resto (páginas, /auth, /setup) passa pelo middleware. */
export const config = {
  matcher: ['/((?!_next/|api/health|favicon.ico|icon|apple-icon|robots.txt|.*\\.(?:png|jpg|svg|ico|webp|css|js|woff2?)$).*)'],
};
