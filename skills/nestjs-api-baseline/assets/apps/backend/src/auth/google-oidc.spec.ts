import { createHash } from 'node:crypto';
import { FakeGoogleOidc, hashNonce, identityFromClaims } from './google-oidc';

const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

describe('identityFromClaims', () => {
  const base = { iss: 'https://accounts.google.com', sub: 's1', email: 'A@Example.com', email_verified: true };

  it('normaliza o e-mail e exige o nonce em hash', () => {
    const id = identityFromClaims({ ...base, nonce: hashNonce('n1') }, 'n1');
    expect(id).toMatchObject({ subject: 's1', email: 'a@example.com', emailVerified: true });
  });

  it('recusa nonce trocado, ausente ou emissor estranho', () => {
    expect(() => identityFromClaims({ ...base, nonce: hashNonce('outro') }, 'n1')).toThrow('UNAUTHENTICATED');
    expect(() => identityFromClaims(base, 'n1')).toThrow('UNAUTHENTICATED');
    expect(() => identityFromClaims({ ...base, iss: 'https://evil.example' }, null)).toThrow('UNAUTHENTICATED');
  });

  it('email_verified ausente conta como falso', () => {
    expect(identityFromClaims({ ...base, email_verified: undefined }, null).emailVerified).toBe(false);
  });
});

describe('FakeGoogleOidc confere o PKCE como o Google', () => {
  const fake = new FakeGoogleOidc();

  it('aceita o verifier certo e recusa o errado', async () => {
    const code = FakeGoogleOidc.encode({ sub: 's1', email: 'a@example.com', nonce: 'n1', codeChallenge: challengeOf('v1') });
    await expect(fake.exchangeCode({ code, codeVerifier: 'v1', nonce: 'n1' })).resolves.toMatchObject({ subject: 's1' });
    await expect(fake.exchangeCode({ code, codeVerifier: 'v2', nonce: 'n1' })).rejects.toThrow('UNAUTHENTICATED');
  });
});
