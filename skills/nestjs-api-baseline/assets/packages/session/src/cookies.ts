// Sem `server-only`: o middleware (edge) também importa este arquivo.

/** Tempo de vida dos cookies = TTL dos tokens na API. */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface CookieNames {
  access: string;
  refresh: string;
  /** Contador curto da rota de refresh para quebrar laço de redirect. */
  rf: string;
}

/** `${prefix}_access`, `${prefix}_refresh`, `${prefix}_rf`. Um prefixo por app (cms, app) evita colisão no mesmo domínio. */
export function cookieNames(prefix: string): CookieNames {
  return { access: `${prefix}_access`, refresh: `${prefix}_refresh`, rf: `${prefix}_rf` };
}

/** httpOnly, lax, secure em produção, path `/`, sem Domain (fica no host do app). */
export function sessionCookieOptions(kind: 'access' | 'refresh') {
  return {
    httpOnly: true as const,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: kind === 'access' ? ACCESS_TOKEN_TTL_SECONDS : REFRESH_TOKEN_TTL_SECONDS,
  };
}

/** Para o middleware: só confere que o cookie de refresh existe (sem validar). Não é credencial. */
export function hasSessionCookie(req: { cookies: { get(name: string): { value: string } | undefined } }, prefix: string): boolean {
  return Boolean(req.cookies.get(cookieNames(prefix).refresh)?.value);
}

/** O access token vence em menos de `marginSeconds`? Só lê o `exp` (a API é quem valida a assinatura). */
export function isAccessTokenExpiring(token: string, marginSeconds = 30, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: unknown };
    return typeof payload.exp !== 'number' || payload.exp - marginSeconds <= nowSeconds;
  } catch {
    return true;
  }
}
