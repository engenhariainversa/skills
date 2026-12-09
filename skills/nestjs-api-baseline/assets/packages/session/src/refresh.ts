export type SessionTokens = { accessToken: string; refreshToken: string };

/** Uma rotação resolvida fica guardada um instante: requisição atrasada com o token velho reaproveita. */
export const REUSE_GRACE_MS = 30_000;

/**
 * Single-flight da rotação por refresh token. A API derruba a família quando um token já
 * rotacionado aparece de novo, então duas requisições simultâneas (duas abas, prefetch +
 * navegação) PRECISAM dividir uma chamada só. Falha é esquecida na hora: o próximo tenta de novo.
 * Estado por processo: com várias réplicas do Next, use sticky session ou aceite o raro relogin.
 */
export function singleFlight(rotate: (refreshToken: string) => Promise<SessionTokens>): (refreshToken: string) => Promise<SessionTokens> {
  const inflight = new Map<string, Promise<SessionTokens>>();
  return (refreshToken) => {
    const existing = inflight.get(refreshToken);
    if (existing) return existing;
    const p = rotate(refreshToken);
    inflight.set(refreshToken, p);
    p.then(
      () => {
        const t = setTimeout(() => inflight.delete(refreshToken), REUSE_GRACE_MS);
        (t as { unref?: () => void }).unref?.();
      },
      () => inflight.delete(refreshToken),
    );
    return p;
  };
}
