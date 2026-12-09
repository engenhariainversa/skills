import { createHash, randomBytes } from 'node:crypto';

/**
 * Chaves de API no formato `<prefixo>_<tipo>_<43 chars>` (32 bytes em base64url).
 *   secret      `<prefixo>_sk_...`  servidor do cliente; nunca no navegador
 *   publishable `<prefixo>_pk_...`  pode ir no navegador; só leitura e amarrada a Origin
 * O prefixo tipado deixa o secret scanning (GitHub e afins) reconhecer a chave vazada e o
 * throttler separar chave de JWT sem ir ao banco.
 */
// Troque <prefixo> pelo nome curto do produto, em minúsculas (ex.: 'acme_').
export const API_KEY_PREFIX = '<prefixo>_';
export type ApiKeyKind = 'secret' | 'publishable';
const KIND_TAG: Record<ApiKeyKind, string> = { secret: 'sk_', publishable: 'pk_' };
const KEY_RE = /^[a-z0-9]+_(?:sk|pk)_[A-Za-z0-9_-]{43}$/;

/**
 * sha256 puro basta (sem salt, sem hash lento): a chave tem 256 bits aleatórios, não é senha,
 * e o digest direto deixa a busca ir no índice único.
 */
export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** Chave nova. `key` aparece UMA vez para o dono; o banco guarda `hash`, `prefix` e `last4`. */
export function generateApiKey(kind: ApiKeyKind): { key: string; hash: string; prefix: string; last4: string } {
  const head = API_KEY_PREFIX + KIND_TAG[kind];
  const key = head + randomBytes(32).toString('base64url');
  return { key, hash: hashApiKey(key), prefix: head, last4: key.slice(-4) };
}

/** Para a tela: `<prefixo>_sk_…a9F2`. */
export function displayApiKey(row: { prefix: string; last4: string }): string {
  return `${row.prefix}…${row.last4}`;
}

/** A chave de `Authorization: Bearer ...`, ou null se ausente ou malformada (regex estrita, antes do banco). */
export function apiKeyFromHeader(header: string | undefined): string | null {
  const m = header?.match(/^Bearer\s+(\S+)\s*$/i);
  return m && KEY_RE.test(m[1]!) && m[1]!.startsWith(API_KEY_PREFIX) ? m[1]! : null;
}

export function kindOfKey(key: string): ApiKeyKind {
  return key.startsWith(API_KEY_PREFIX + KIND_TAG.publishable) ? 'publishable' : 'secret';
}
