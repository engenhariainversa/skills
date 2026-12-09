// Peças comuns do store-sync: ficha versionada, limites, diff e plano.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MOBILE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const STORE_DIR = path.join(MOBILE_DIR, 'store');

/** Limites das lojas, conferidos antes de qualquer chamada. `bytes` = conta em bytes UTF-8. */
const LIMITS = {
  name: 30,
  subtitle: 30,
  keywords: { max: 100, bytes: true },
  promotional_text: 170,
  description: 4000,
  short_description: 80,
  release_notes: 4000,
  review_notes: 4000,
};

const readText = (locale, name) => {
  const file = path.join(STORE_DIR, locale, `${name}.txt`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : null;
};

/** Lê store/listing.json e os textos de store/<locale>/*.txt. */
export function loadListing() {
  const config = JSON.parse(fs.readFileSync(path.join(STORE_DIR, 'listing.json'), 'utf8'));
  const texts = Object.fromEntries(Object.keys(LIMITS).map((k) => [k, readText(config.locale, k)]));
  const assetsDir = path.resolve(STORE_DIR, config.assetsDir);
  return { config, texts, assetsDir };
}

export function validateListing({ config, texts }) {
  const errors = [];
  for (const [key, limit] of Object.entries(LIMITS)) {
    const value = texts[key];
    if (value == null) continue;
    const { max, bytes } = typeof limit === 'number' ? { max: limit, bytes: false } : limit;
    const size = bytes ? Buffer.byteLength(value) : [...value].length;
    if (size > max) errors.push(`${config.locale}/${key}.txt: ${size} ${bytes ? 'bytes' : 'caracteres'} (máx. ${max})`);
  }
  if (texts.keywords && /,\s/.test(texts.keywords)) errors.push('keywords.txt: vírgula sem espaço depois (espaço gasta bytes)');
  if (JSON.stringify(config).includes('<')) errors.push('listing.json ainda tem placeholder <...>');
  return errors;
}

/** PNGs de assetsDir/screenshots/<grupo>/, em ordem de nome (01-..., 02-...). */
export function screenshotFiles(group, assetsDir) {
  const dir = path.join(assetsDir, 'screenshots', group);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort().map((f) => path.join(dir, f));
}

/** Compara só as chaves de `want` (null = "não gerencio"). Devolve [{ field, from, to, secret }]. */
export function diffFields(have, want, { secrets = [] } = {}) {
  const out = [];
  for (const [field, to] of Object.entries(want)) {
    if (to === null || to === undefined) continue;
    const raw = have?.[field];
    const from = raw === undefined || raw === '' ? null : raw;
    const same = typeof to === 'string' && typeof from === 'string' ? from.trim() === to.trim() : from === to;
    if (!same) out.push({ field, from, to, secret: secrets.includes(field) });
  }
  return out;
}

const short = (v) => {
  if (v === null || v === undefined) return '∅';
  const s = (typeof v === 'string' ? v : JSON.stringify(v)).replace(/\s+/g, ' ');
  return s.length > 70 ? `${s.slice(0, 67)}…` : s;
};

export function formatPlan(steps) {
  if (!steps.length) return 'Nada a mudar: a loja já está igual à ficha.';
  const lines = [];
  for (const step of steps) {
    lines.push(`• ${step.label}`);
    for (const c of step.changes ?? []) {
      lines.push(`    ${c.field}: ${c.secret ? (c.from ? '•••' : '∅') : short(c.from)} → ${c.secret ? '•••' : short(c.to)}`);
    }
  }
  return lines.join('\n');
}

export async function applyPlan(steps) {
  for (const step of steps) {
    console.log(`→ ${step.label}`);
    await step.apply();
  }
}

/** KEY=valor por linha; o ambiente tem precedência. Arquivo ausente = {}. Nada é impresso. */
export function readEnvFile(file, keys) {
  const out = {};
  if (file && fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)=(.*)$/);
      if (m && keys.includes(m[1])) out[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  for (const k of keys) if (process.env[k]) out[k] = process.env[k];
  return out;
}
