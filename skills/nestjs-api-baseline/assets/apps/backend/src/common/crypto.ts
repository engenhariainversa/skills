import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Segredos em repouso (token OAuth de terceiro, credencial de integração, segredo de webhook):
 * AES-256-GCM com anel de chaves versionado.
 *
 *   SECRETS_ENCRYPTION_KEYS="1=<base64 32 bytes>,2=<base64 32 bytes>"
 *
 * A maior versão cifra; todas decifram. Envelope: `v{n}.base64(iv).base64(tag).base64(ct)`,
 * autocontido numa coluna de texto. AAD = id da linha dona: o blob de uma linha não abre em outra.
 * Puro: sem leitura de env aqui (o env.ts valida com `parseKeyRing`, o serviço injeta o anel).
 */
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
export const KEY_BYTES = 32;

export interface KeyRing {
  /** Maior versão: a que cifra. */
  readonly current: number;
  key(version: number): Buffer;
  has(version: number): boolean;
}

export function parseKeyRing(spec: string): KeyRing {
  const keys = new Map<number, Buffer>();
  for (const entry of spec.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    const versionText = eq === -1 ? '' : trimmed.slice(0, eq).trim();
    if (!/^\d+$/.test(versionText) || Number(versionText) < 1) {
      throw new Error('SECRETS_ENCRYPTION_KEYS precisa ser "1=<base64>,2=<base64>" (versões inteiras >= 1)');
    }
    const version = Number(versionText);
    const key = Buffer.from(trimmed.slice(eq + 1).trim(), 'base64');
    if (key.length !== KEY_BYTES) throw new Error(`Chave versão ${version}: precisa de 32 bytes em base64`);
    if (keys.has(version) && !keys.get(version)!.equals(key)) {
      throw new Error(`Chave versão ${version} definida duas vezes com valores diferentes`);
    }
    keys.set(version, key);
  }
  if (keys.size === 0) throw new Error('SECRETS_ENCRYPTION_KEYS vazia');
  const current = Math.max(...keys.keys());
  return {
    current,
    has: (version) => keys.has(version),
    key(version) {
      const key = keys.get(version);
      if (!key) throw new Error(`Chave versão ${version} não configurada`);
      return key;
    },
  };
}

const MALFORMED = 'Segredo inválido: envelope malformado';

export function parseEnvelope(envelope: string): { version: number; iv: Buffer; tag: Buffer; ciphertext: Buffer } {
  const parts = envelope.split('.');
  const match = parts.length === 4 ? /^v(\d+)$/.exec(parts[0]!) : null;
  if (!match || Number(match[1]) < 1) throw new Error(MALFORMED);
  const [iv, tag, ciphertext] = parts.slice(1).map((p) => Buffer.from(p, 'base64')) as [Buffer, Buffer, Buffer];
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error(MALFORMED);
  return { version: Number(match[1]), iv, tag, ciphertext };
}

/** Cifra com a versão atual. `aad` = id da linha que guarda o blob (obrigatório em dado novo). */
export function encryptSecret(plain: string, keys: KeyRing, aad: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, keys.key(keys.current), iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [`v${keys.current}`, ...[iv, cipher.getAuthTag(), ciphertext].map((b) => b.toString('base64'))].join('.');
}

/**
 * Decifra. Lança se o blob foi adulterado, truncado, cifrado para outra linha ou com chave que o
 * anel não tem. A mensagem nunca diz qual dos motivos nem carrega material de chave.
 */
export function decryptSecret(envelope: string, keys: KeyRing, aad: string): string {
  const parsed = parseEnvelope(envelope);
  if (!keys.has(parsed.version)) throw new Error(`Segredo inválido: chave versão ${parsed.version} não configurada`);
  try {
    const decipher = createDecipheriv(ALGORITHM, keys.key(parsed.version), parsed.iv);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(parsed.tag);
    return Buffer.concat([decipher.update(parsed.ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Segredo inválido: não foi possível decifrar');
  }
}

/**
 * Recifra um blob com a versão atual. `null` quando já está nela (idempotente). Puro: quem
 * chama grava, com guarda de corrida (veja `scripts/rotate-secrets.ts`).
 */
export function resealSecret(envelope: string, keys: KeyRing, aad: string): string | null {
  if (parseEnvelope(envelope).version === keys.current) return null;
  return encryptSecret(decryptSecret(envelope, keys, aad), keys, aad);
}

/** Para exibir sem revelar: `sk_l…9f2a`. */
export function maskSecret(value: string, visible = 4): string {
  return value.length <= visible * 2 ? '…' : `${value.slice(0, visible)}…${value.slice(-visible)}`;
}
