/**
 * Preload de `emit-schema` / codegen: gerar o schema GraphQL não precisa de banco nem SMTP, mas
 * importar os resolvers avalia `config/env.ts`, que valida o ambiente. Aqui as obrigatórias
 * ganham placeholder quando faltam, para o codegen rodar sem `.env` (CI, clone novo).
 * Valor real, quando existe, sempre vence.
 *
 *   node -r ts-node/register -r ./src/scripts/codegen-env.ts src/scripts/emit-schema.ts
 */
const PLACEHOLDERS: Record<string, string> = {
  DATABASE_URL: 'postgresql://codegen:codegen@localhost:5432/codegen',
  JWT_SECRET: 'codegen-placeholder-secret-not-used-0000000',
  STAFF_JWT_SECRET: 'codegen-placeholder-staff-secret-not-used-00',
  CODE_PEPPER: 'codegen-placeholder-pepper',
  // 32 bytes zerados: nunca cifram nada durante o codegen.
  SECRETS_ENCRYPTION_KEYS: '1=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  CORS_ORIGINS: 'http://localhost:4051',
  APP_URL: 'http://localhost:4051',
  // Google falso: o codegen não precisa de client id (o env recusa o fake só em produção).
  AUTH_GOOGLE_FAKE: '1',
};

try {
  process.loadEnvFile('.env');
} catch {
  /* sem .env */
}
for (const [key, value] of Object.entries(PLACEHOLDERS)) process.env[key] ??= value;
