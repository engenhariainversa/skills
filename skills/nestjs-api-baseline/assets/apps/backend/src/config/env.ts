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

/** Lista separada por vírgula; vazio = lista vazia. */
const csv = z
  .string()
  .optional()
  .transform((s) => (s ?? '').split(',').map((v) => v.trim()).filter(Boolean));

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().default(4050),
    DATABASE_URL: z.string().url(),
    JWT_SECRET: z.string().min(32),
    // Segredo PRÓPRIO dos tokens de staff (CMS/admin). Igual ao do app = uma população abre a outra.
    STAFF_JWT_SECRET: z.string().min(32),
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
    // Login com Google. Client "Web application" do console; redirect URIs de todos os apps web.
    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,
    GOOGLE_REDIRECT_URIS: csv,
    // Client ids nativos (iOS, Android) aceitos como audiência do id_token do mobile.
    GOOGLE_NATIVE_CLIENT_IDS: csv,
    // Google falso (página de consentimento local, PKCE conferido). Recusado em produção.
    AUTH_GOOGLE_FAKE: booleanish,
    // MFA do app depois do Google: new-device (padrão), always ou off. Staff é sempre `always`.
    APP_MFA: z.enum(['new-device', 'always', 'off']).default('new-device'),
    // "Entrar com e-mail" (só o código) para quem não tem Google. `false` = só Google + código.
    APP_EMAIL_LOGIN: z
      .string()
      .optional()
      .transform((v) => !['false', '0', 'no', 'off'].includes((v ?? '').trim().toLowerCase())),
    // Primeiro acesso (/setup): token de uso único. Vazio = a API gera um no boot e imprime UMA
    // vez no log. Com mais de uma réplica, defina aqui (cada processo geraria o seu).
    SETUP_TOKEN: optionalString.pipe(z.string().min(32, 'mínimo de 32 caracteres (openssl rand -hex 32)').optional()),
    // Opcional: só estes e-mails podem ser o primeiro admin no /setup. Vazio = qualquer e-mail.
    STAFF_BOOTSTRAP_EMAILS: csv,
  })
  .superRefine((e, ctx) => {
    if (e.STAFF_JWT_SECRET === e.JWT_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['STAFF_JWT_SECRET'], message: 'precisa ser diferente de JWT_SECRET' });
    }
    if (e.AUTH_GOOGLE_FAKE && e.NODE_ENV === 'production') {
      ctx.addIssue({ code: 'custom', path: ['AUTH_GOOGLE_FAKE'], message: 'proibido em produção' });
    }
    if (!e.AUTH_GOOGLE_FAKE) {
      for (const key of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] as const) {
        if (!e[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'obrigatório (ou AUTH_GOOGLE_FAKE=1 fora de produção)' });
      }
      if (e.GOOGLE_REDIRECT_URIS.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['GOOGLE_REDIRECT_URIS'], message: 'liste o callback de cada app web' });
      }
    }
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
