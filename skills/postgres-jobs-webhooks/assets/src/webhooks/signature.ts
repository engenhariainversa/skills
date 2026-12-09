import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Assinatura de webhook no formato do mercado (o mesmo de Stripe e afins):
 *
 *   X-Webhook-Signature: t=<unix segundos>,v1=<hex HMAC-SHA256(secret, "<t>.<corpo bruto>")>
 *
 * - `t` entra no HMAC: uma requisição capturada não serve depois de TOLERANCE_S.
 * - Mais de um `v1` no header é aceito: na troca de segredo, assine com os dois por um tempo.
 * - Este arquivo serve aos dois lados: o dispatcher assina, o receptor verifica (copie
 *   `verifyWebhookSignature` para a doc pública ou para o app que recebe).
 * Renomeie os headers para `X-<App>-*`.
 */
export const SIGNATURE_HEADER = 'X-Webhook-Signature';
export const EVENT_ID_HEADER = 'X-Webhook-Id';
export const EVENT_TYPE_HEADER = 'X-Webhook-Event';
export const TOLERANCE_S = 300;
export const SECRET_PREFIX = 'whsec_';

/** Segredo de endpoint novo: mostrado UMA vez, depois só guardado cifrado (`sealSecret`). */
export function generateWebhookSecret(): string {
  return SECRET_PREFIX + randomBytes(32).toString('base64url');
}

function hmac(secret: string, t: number, rawBody: string): Buffer {
  return createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
}

export function signWebhook(secret: string, t: number, rawBody: string): string {
  return `t=${t},v1=${hmac(secret, t, rawBody).toString('hex')}`;
}

/** Comparação em tempo constante, dentro de ±TOLERANCE_S. Nunca lança. */
export function verifyWebhookSignature(secret: string, header: string | null | undefined, rawBody: string, now: Date = new Date()): boolean {
  try {
    if (!secret || !header || typeof rawBody !== 'string') return false;
    let t: number | null = null;
    const candidates: string[] = [];
    for (const pair of header.split(',')) {
      const eq = pair.indexOf('=');
      if (eq < 0) continue;
      const key = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (key === 't' && /^\d{1,12}$/.test(value)) t = Number(value);
      else if (key === 'v1' && /^[0-9a-f]{64}$/i.test(value)) candidates.push(value);
    }
    if (t === null || candidates.length === 0) return false;
    if (Math.abs(now.getTime() / 1000 - t) > TOLERANCE_S) return false;
    const expected = hmac(secret, t, rawBody);
    let match = false;
    for (const c of candidates) {
      // Sem curto-circuito: confere todos.
      if (timingSafeEqual(Buffer.from(c, 'hex'), expected)) match = true;
    }
    return match;
  } catch {
    return false;
  }
}

/** Segredo compartilhado vindo de URL/header (sem HMAC): mesmo tamanho ou não, tempo constante. */
export function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

// ── Segredo cifrado em repouso ─────────────────────────────────────────────────────────
// AES-256-GCM com o id do endpoint como AAD (um segredo copiado para outra linha não abre).
// WEBHOOK_SECRET_KEYS="1:<base64 32 bytes>,2:<base64 32 bytes>": a maior versão cifra, todas
// abrem. Trocar a chave = adicionar versão nova e re-cifrar em lote. Se o projeto já tem um
// cofre de credenciais, use o dele no lugar destas duas funções.

export interface SealedSecret {
  secretCiphertext: string;
  secretKeyVersion: number;
}

function keys(env: NodeJS.ProcessEnv = process.env): Map<number, Buffer> {
  const map = new Map<number, Buffer>();
  for (const part of (env.WEBHOOK_SECRET_KEYS ?? '').split(',')) {
    const [v, b64] = part.trim().split(':');
    const key = Buffer.from(b64 ?? '', 'base64');
    if (v && /^\d+$/.test(v) && key.length === 32) map.set(Number(v), key);
  }
  if (map.size === 0) throw new Error('WEBHOOK_SECRET_KEYS missing or invalid');
  return map;
}

export function sealSecret(endpointId: string, secret: string): SealedSecret {
  const all = keys();
  const version = Math.max(...all.keys());
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', all.get(version)!, iv);
  cipher.setAAD(Buffer.from(endpointId));
  const ct = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return { secretCiphertext: Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64'), secretKeyVersion: version };
}

export function openSecret(endpoint: { id: string } & SealedSecret): string {
  const key = keys().get(endpoint.secretKeyVersion);
  if (!key) throw new Error('unknown key version');
  const raw = Buffer.from(endpoint.secretCiphertext, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(endpoint.id));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
