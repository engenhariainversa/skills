import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { safeNext } from './redirect';

/**
 * Login com Google no Next (as duas populações usam isto, cada uma com o seu prefixo):
 *
 *   GET /auth/google?next=/x  → `startGoogleLogin`: gera state + PKCE + nonce, guarda no cookie
 *                                `<prefixo>_oauth` (HttpOnly, path /auth/google, 10 min) e manda
 *                                a pessoa ao Google com o challenge e o HASH do nonce.
 *   GET /auth/google/callback → `readGoogleCallback`: apaga o cookie, confere o state em tempo
 *                                constante e devolve code + verifier + nonce para a server side
 *                                chamar `signInWithGoogle` na API (o client secret mora lá).
 *
 * Depois: sessão pronta → `setSessionCookies`; MFA → `setMfaChallenge` e vai para a tela do código.
 */
const OAUTH_TTL_SECONDS = 10 * 60;
const MFA_TTL_SECONDS = 10 * 60;
const DEVICE_TTL_SECONDS = 30 * 24 * 60 * 60;
const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

const b64url = (bytes: Buffer) => bytes.toString('base64url');
const sha256url = (value: string) => createHash('sha256').update(value).digest('base64url');

type OAuthCookie = { state: string; verifier: string; nonce: string; next: string };

function secureCookie(path: string, maxAge: number) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path, maxAge };
}

export type GoogleStartOptions = {
  cookiePrefix: string;
  clientId: string;
  /** Exatamente o cadastrado no console e listado em GOOGLE_REDIRECT_URIS da API. */
  redirectUri: string;
  defaultNext: string;
  /** Dev/e2e com `AUTH_GOOGLE_FAKE=1`: `${API_URL}/auth/google/fake`. Ausente = Google real. */
  authorizeUrl?: string;
};

/** Corpo de `app/auth/google/route.ts`. */
export function startGoogleLogin(req: NextRequest, opts: GoogleStartOptions): NextResponse {
  const data: OAuthCookie = {
    state: b64url(randomBytes(24)),
    verifier: b64url(randomBytes(32)),
    nonce: b64url(randomBytes(24)),
    next: safeNext(req.nextUrl.searchParams.get('next'), opts.defaultNext),
  };
  const url = new URL(opts.authorizeUrl ?? GOOGLE_AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: data.state,
    code_challenge: sha256url(data.verifier),
    code_challenge_method: 'S256',
    nonce: sha256url(data.nonce),
    access_type: 'online', // só login: nenhum refresh token do Google guardado
    prompt: 'select_account',
  }).toString();

  const res = NextResponse.redirect(url.toString(), 302);
  res.cookies.set(`${opts.cookiePrefix}_oauth`, b64url(Buffer.from(JSON.stringify(data))), secureCookie('/auth/google', OAUTH_TTL_SECONDS));
  return res;
}

export type GoogleCallback =
  | { ok: true; code: string; codeVerifier: string; nonce: string; next: string }
  | { ok: false; error: 'OAUTH_DENIED' | 'OAUTH_STATE_INVALID' };

/** Corpo de `app/auth/google/callback/route.ts` (antes de chamar a API). Sempre apaga o cookie. */
export async function readGoogleCallback(req: NextRequest, cookiePrefix: string): Promise<GoogleCallback> {
  const jar = await cookies();
  const raw = jar.get(`${cookiePrefix}_oauth`)?.value;
  jar.delete({ name: `${cookiePrefix}_oauth`, path: '/auth/google' });

  const params = req.nextUrl.searchParams;
  if (params.get('error')) return { ok: false, error: 'OAUTH_DENIED' };
  const code = params.get('code');
  const state = params.get('state');
  let data: OAuthCookie | null = null;
  try {
    data = raw ? (JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as OAuthCookie) : null;
  } catch {
    data = null;
  }
  if (!code || !state || !data?.state) return { ok: false, error: 'OAUTH_STATE_INVALID' };
  const a = Buffer.from(state);
  const b = Buffer.from(data.state);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, error: 'OAUTH_STATE_INVALID' };
  return { ok: true, code, codeVerifier: data.verifier, nonce: data.nonce, next: data.next };
}

// ── Segundo fator ───────────────────────────────────────────────────────────
// O challenge do MFA nunca vai na URL (fica em histórico e em log de proxy): cookie HttpOnly.

export async function setMfaChallenge(cookiePrefix: string, challengeToken: string, next: string): Promise<void> {
  const value = b64url(Buffer.from(JSON.stringify({ challengeToken, next })));
  (await cookies()).set(`${cookiePrefix}_mfa`, value, secureCookie('/', MFA_TTL_SECONDS));
}

export async function readMfaChallenge(cookiePrefix: string): Promise<{ challengeToken: string; next: string } | null> {
  const raw = (await cookies()).get(`${cookiePrefix}_mfa`)?.value;
  if (!raw) return null;
  try {
    return JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export async function clearMfaChallenge(cookiePrefix: string): Promise<void> {
  (await cookies()).delete(`${cookiePrefix}_mfa`);
}

/** "Confiar neste aparelho" (só app; staff nunca). Sobrevive ao logout de propósito. */
export async function setTrustedDevice(cookiePrefix: string, token: string): Promise<void> {
  (await cookies()).set(`${cookiePrefix}_device`, token, secureCookie('/', DEVICE_TTL_SECONDS));
}

export async function readTrustedDevice(cookiePrefix: string): Promise<string | null> {
  return (await cookies()).get(`${cookiePrefix}_device`)?.value ?? null;
}
