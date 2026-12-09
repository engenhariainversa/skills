import { timingSafeEqual } from "node:crypto";

/**
 * Chave que o backend manda em `x-landing-key` (revalidação, leitura do rascunho). Em produção
 * sem a env, nada é aceito; em dev há um valor fixo para o compose subir sem configuração.
 */
export function landingKey(): string {
  return process.env.LANDING_API_KEY ?? (process.env.NODE_ENV === "production" ? "" : "dev-landing-key");
}

/** Comparação em tempo constante. Tamanhos diferentes saem antes (timingSafeEqual lança). */
export function isLandingKey(provided: string | null): boolean {
  const expected = landingKey();
  if (!expected || !provided) return false;
  const given = Buffer.from(provided);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
