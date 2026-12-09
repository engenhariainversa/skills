// Fuso fixo antes de qualquer conta com Date. `??=` deixa um TZ explícito (CI, Docker) vencer.
process.env.TZ ??= 'America/Sao_Paulo';

import { z } from 'zod';
import { parseKeyRing } from '../common/crypto';

// `.env` do app quando existir (Node >= 20.12). Variável já definida no ambiente vence.
try {
  process.loadEnvFile('.env');
} catch {
  /* sem .env: só process.env */
}

/** String opcional onde vazio (`SMTP_URL=` no .env) conta como ausente. */
const optionalString = z
  .string()
  .optional()
  .transform((value) => (value && value.trim() !== '' ? value : undefined));

/** `true|1|yes|on` (qualquer caixa) liga; o resto, inclusive ausente, desliga. */
const booleanish = z
  .string()
  .optional()
  .transform((value) => ['true', '1', 'yes', 'on'].includes((value ?? '').trim().toLowerCase()));

/** URL opcional; vazio conta como ausente. */
const optionalUrl = optionalString.pipe(z.string().url().optional());

/** Anel de chaves validado pelo MESMO parser do runtime: chave ruim derruba o boot, não o primeiro decrypt. */
const keyRing = z.string().refine((value) => {
  try {
    parseKeyRing(value);
    return true;
  } catch {
    return false;
  }
}, 'SECRETS_ENCRYPTION_KEYS precisa ser "1=<base64>,2=<base64>" com chaves de 32 bytes (openssl rand -base64 32)');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4050),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  CODE_PEPPER: z.string().min(16),
  SECRETS_ENCRYPTION_KEYS: keyRing,
  // Segredo compartilhado com os apps Next: habilita o repasse do IP real (x-client-ip).
  INTERNAL_PROXY_SECRET: z.string().min(16).optional(),
  CORS_ORIGINS: z.string().transform((s) => s.split(',').map((o) => o.trim()).filter(Boolean)),
  APP_URL: z.string().url(),
  // E-mail: sem SMTP_URL o mailer só registra no log (CI, primeiro deploy).
  SMTP_URL: optionalUrl,
  MAIL_FROM: z.string().min(3).default('<app> <no-reply@example.com>'),
  UPLOADS_DIR: z.string().default('uploads'),
  // Um interruptor por cron. Ausente = desligado; o setup dos testes nunca liga.
  CLEANUP_CRON_ENABLED: booleanish,
});

export type Env = z.infer<typeof schema>;

function parseEnv(source: NodeJS.ProcessEnv): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    // Nome da variável e motivo, nunca o valor.
    const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Variáveis de ambiente inválidas:\n${lines.join('\n')}`);
  }
  return result.data;
}

export const env: Env = parseEnv(process.env);
