import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env';

/** Prazos e limites do login. Mude aqui, não espalhe números pelo código. */
export const CODE_LENGTH = 6;
export const CODE_TTL_SECONDS = 10 * 60;
export const CODE_MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_SECONDS = 60;
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

export const sha256 = (input: string): string => createHash('sha256').update(input).digest('hex');

/** Código do e-mail: sha256(código + pepper). O pepper fica no env, nunca no banco. */
export const hashCode = (code: string): string => sha256(code + env.CODE_PEPPER);

/** Tokens aleatórios (refresh, links de e-mail, chaves): 256 bits, sha256 puro basta. */
export const hashToken = (token: string): string => sha256(token);

export const generateCode = (): string =>
  randomInt(0, 10 ** CODE_LENGTH)
    .toString()
    .padStart(CODE_LENGTH, '0');

export const generateOpaqueToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

/** Compara dois digests hex em tempo constante. Tamanho diferente devolve false, sem lançar. */
export function hashesMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export const addSeconds = (date: Date, seconds: number): Date => new Date(date.getTime() + seconds * 1000);
