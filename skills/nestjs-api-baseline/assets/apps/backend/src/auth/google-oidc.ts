import { createHash, timingSafeEqual } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { AppError } from '../common/errors';
import type { VerifiedIdentity } from './identity-verifier';

/**
 * Login com Google (OIDC) verificado no servidor. Dois caminhos chegam aqui:
 *
 * - Web (Next): o app gera state + PKCE + nonce, manda a pessoa ao Google e recebe o `code` no
 *   callback dele. A API troca `code + verifier` pelo id_token (o client secret só mora aqui).
 * - Mobile nativo: o SDK do Google devolve o id_token direto ao app, que o manda para a API.
 *
 * Nos dois, a API confere assinatura, emissor, audiência, validade, `email_verified` e o nonce
 * antes de confiar em qualquer campo. E-mail e `sub` soltos vindos do cliente nunca contam.
 */
export const GOOGLE_OIDC = Symbol('GOOGLE_OIDC');

export interface GoogleOidc {
  /** Fluxo web: troca o code (com o verifier do PKCE) e devolve a identidade verificada. */
  exchangeCode(input: { code: string; codeVerifier: string; redirectUri: string; nonce: string }): Promise<VerifiedIdentity>;
  /** Fluxo mobile: confere um id_token emitido para um dos client ids do app. */
  verifyIdToken(input: { idToken: string; nonce?: string | null }): Promise<VerifiedIdentity>;
}

export type GoogleOidcConfig = {
  /** Client id "Web application": o do fluxo web e o `aud` do id_token que o Next recebe. */
  webClientId: string;
  webClientSecret: string;
  /** Client ids nativos (iOS, Android) aceitos como `aud` no fluxo mobile. */
  nativeClientIds: string[];
  /** Redirect URIs cadastrados no console, exatamente iguais (um por app web, das duas populações). */
  allowedRedirectUris: string[];
};

const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

/** sha256 base64url: formato do `nonce` que o app manda ao Google (o cru fica no cookie). */
export const hashNonce = (nonce: string): string => createHash('sha256').update(nonce).digest('base64url');

function sameString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

type IdTokenClaims = {
  iss?: string;
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  nonce?: string;
};

/** Regras comuns aos dois fluxos. Lança `UNAUTHENTICATED` sem dizer qual regra falhou. */
export function identityFromClaims(claims: IdTokenClaims | undefined, expectedNonce: string | null): VerifiedIdentity {
  if (!claims?.sub || !claims.iss || !ISSUERS.has(claims.iss)) throw new AppError('UNAUTHENTICATED');
  if (expectedNonce !== null && (!claims.nonce || !sameString(claims.nonce, hashNonce(expectedNonce)))) {
    throw new AppError('UNAUTHENTICATED');
  }
  return {
    subject: claims.sub,
    email: claims.email?.trim().toLowerCase() ?? null,
    emailVerified: claims.email_verified === true,
    name: claims.name ?? null,
    provider: 'google.com',
  };
}

export class GoogleOidcClient implements GoogleOidc {
  private readonly client: OAuth2Client;

  constructor(private readonly config: GoogleOidcConfig) {
    this.client = new OAuth2Client({ clientId: config.webClientId, clientSecret: config.webClientSecret });
  }

  async exchangeCode(input: { code: string; codeVerifier: string; redirectUri: string; nonce: string }): Promise<VerifiedIdentity> {
    // Redirect fora da lista: alguém tentando trocar um code emitido para outro destino.
    if (!this.config.allowedRedirectUris.includes(input.redirectUri)) throw new AppError('UNAUTHENTICATED');
    let idToken: string | null | undefined;
    try {
      const { tokens } = await this.client.getToken({
        code: input.code,
        codeVerifier: input.codeVerifier,
        redirect_uri: input.redirectUri,
      });
      idToken = tokens.id_token;
    } catch (err) {
      // Só a classe: a mensagem da troca pode ecoar o code.
      console.warn(`[google-oidc] troca do code falhou: ${err instanceof Error ? err.name : 'erro'}`);
      throw new AppError('UNAUTHENTICATED');
    }
    if (!idToken) throw new AppError('UNAUTHENTICATED');
    return this.verify(idToken, [this.config.webClientId], input.nonce);
  }

  verifyIdToken(input: { idToken: string; nonce?: string | null }): Promise<VerifiedIdentity> {
    return this.verify(input.idToken, [this.config.webClientId, ...this.config.nativeClientIds], input.nonce ?? null);
  }

  private async verify(idToken: string, audience: string[], nonce: string | null): Promise<VerifiedIdentity> {
    try {
      // Confere assinatura (chaves públicas do Google, com cache), `aud` e `exp`.
      const ticket = await this.client.verifyIdToken({ idToken, audience });
      return identityFromClaims(ticket.getPayload(), nonce);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError('UNAUTHENTICATED');
    }
  }
}

/**
 * Google falso para dev e testes (`AUTH_GOOGLE_FAKE=1`, recusado em produção pelo env).
 * O "code" e o "id_token" são o JSON das claims em base64url. A troca ainda exige o PKCE: o code
 * carrega o `code_challenge` e só vale com o verifier que gera aquele challenge.
 */
export class FakeGoogleOidc implements GoogleOidc {
  async exchangeCode(input: { code: string; codeVerifier: string; nonce: string }): Promise<VerifiedIdentity> {
    const data = FakeGoogleOidc.decode(input.code);
    const challenge = createHash('sha256').update(input.codeVerifier).digest('base64url');
    if (data.codeChallenge !== challenge) throw new AppError('UNAUTHENTICATED');
    return identityFromClaims({ iss: 'accounts.google.com', ...data }, input.nonce);
  }

  async verifyIdToken(input: { idToken: string; nonce?: string | null }): Promise<VerifiedIdentity> {
    return identityFromClaims({ iss: 'accounts.google.com', ...FakeGoogleOidc.decode(input.idToken) }, input.nonce ?? null);
  }

  /**
   * Monta o code/id_token falso nos testes. `nonce` é o CRU: aplica o hash como o app faria ao
   * mandar ao Google. (A página `google-fake.controller.ts` recebe o nonce já em hash.)
   */
  static encode(claims: IdTokenClaims & { sub: string; codeChallenge?: string }): string {
    const withNonce = claims.nonce ? { ...claims, nonce: hashNonce(claims.nonce) } : claims;
    return Buffer.from(JSON.stringify({ email_verified: true, ...withNonce })).toString('base64url');
  }

  private static decode(value: string): IdTokenClaims & { codeChallenge?: string } {
    try {
      return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    } catch {
      throw new AppError('UNAUTHENTICATED');
    }
  }
}
