/**
 * Login social verificado no servidor. O app manda o ID token do provedor (Google, Apple,
 * Firebase); a API confere assinatura, emissor, audiência e validade antes de confiar em
 * qualquer campo. Nunca aceite e-mail ou uid vindos soltos do cliente.
 *
 * O verificador é uma porta injetável: produção usa o SDK do provedor, testes usam o fake.
 */
export type VerifiedIdentity = {
  /** Id estável da conta no provedor. E-mail pode mudar; `subject` não. */
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  /** Por onde a pessoa entrou (`google.com`, `apple.com`...). */
  provider: string;
};

export const IDENTITY_VERIFIER = Symbol('IDENTITY_VERIFIER');

export interface IdentityVerifier {
  /** Token ruim lança AppError('UNAUTHENTICATED'); config inválida lança AppError('SERVICE_UNAVAILABLE'). */
  verify(idToken: string): Promise<VerifiedIdentity>;
}

/** Provedores aceitos. Um provedor novo no console não entra sozinho no login. */
export const ALLOWED_PROVIDERS = new Set(['google.com', 'apple.com']);

/**
 * Credencial de conta de serviço em uma linha do `.env`: JSON cru ou base64 do JSON.
 * Lança com mensagem clara (sem o conteúdo) quando não dá para ler.
 */
export function parseServiceAccount(raw: string | undefined): Record<string, string> | null {
  const value = raw?.trim();
  if (!value) return null;
  const json = value.startsWith('{') ? value : Buffer.from(value, 'base64').toString('utf8');
  try {
    const parsed = JSON.parse(json) as Record<string, string>;
    if (!parsed.client_email || !parsed.private_key) throw new Error('faltam client_email/private_key');
    return parsed;
  } catch (err) {
    throw new Error(`Conta de serviço inválida: ${err instanceof Error ? err.message : 'JSON ilegível'}`);
  }
}

/** Fake dos testes: o "token" é o JSON da identidade em base64url. */
export class FakeIdentityVerifier implements IdentityVerifier {
  async verify(idToken: string): Promise<VerifiedIdentity> {
    const identity = JSON.parse(Buffer.from(idToken, 'base64url').toString('utf8')) as VerifiedIdentity;
    if (!identity.subject) throw new Error('fake: subject ausente');
    return identity;
  }

  static token(identity: Partial<VerifiedIdentity> & { subject: string }): string {
    const full: VerifiedIdentity = { email: null, emailVerified: true, name: null, provider: 'google.com', ...identity };
    return Buffer.from(JSON.stringify(full)).toString('base64url');
  }
}
