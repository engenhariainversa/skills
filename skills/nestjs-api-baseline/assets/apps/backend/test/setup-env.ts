// jest `setupFiles` (ou vitest `setupFiles`): roda antes de qualquer import do app. O Prisma e
// o env.ts leem o ambiente no import, então tudo precisa estar aqui, não num beforeAll.
import { assertTestDatabaseUrl } from './db-url-guard';

process.env.DATABASE_URL = assertTestDatabaseUrl(process.env.DATABASE_URL_TEST, process.env.DATABASE_URL);
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ??= 'test-secret-not-for-production-00000000';
process.env.STAFF_JWT_SECRET ??= 'test-staff-secret-not-for-production-0000';
process.env.CODE_PEPPER ??= 'test-pepper-not-for-production';
process.env.SECRETS_ENCRYPTION_KEYS ??= '1=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
process.env.CORS_ORIGINS ??= 'http://localhost:4051';
process.env.APP_URL ??= 'http://app.test';
// Primeiro acesso: token fixo (sem ele a API geraria e imprimiria um) e uma allowlist.
process.env.SETUP_TOKEN ??= 'test-setup-token-not-for-production-0000';
process.env.STAFF_BOOTSTRAP_EMAILS ??= 'admin@example.com';
// Segredo interno: o teste manda x-client-ip e cada caso tem o próprio IP no rate limit.
process.env.INTERNAL_PROXY_SECRET ??= 'test-internal-secret-0000';
// Todo cron desligado e nenhum provedor real: os testes nunca saem para a rede.
for (const key of Object.keys(process.env)) {
  if (key.endsWith('_CRON_ENABLED')) process.env[key] = 'false';
}
delete process.env.SMTP_URL;
// Google falso: o fluxo inteiro (PKCE, nonce, vínculo, MFA) roda sem sair para a rede.
process.env.AUTH_GOOGLE_FAKE = '1';
