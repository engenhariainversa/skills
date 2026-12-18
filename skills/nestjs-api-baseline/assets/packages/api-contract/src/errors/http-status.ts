import type { ErrorCode } from './codes';

/**
 * Status HTTP de cada código. `Record<ErrorCode, number>`: código sem status reprova o typecheck.
 *
 * Nada mapeia para 502/504: atrás da Cloudflare (ou de qualquer proxy que troca a página de
 * erro) o corpo com `code` e `requestId` nunca chega ao cliente. Provedor que recusou o que
 * mandamos = 422; provedor fora do ar = 503 com Retry-After.
 */
export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  INVALID_EMAIL: 400,
  INVALID_CODE: 400,
  TOKEN_INVALID: 400,
  FILE_TYPE_UNSUPPORTED: 400,
  IMAGE_INVALID: 400,
  UNAUTHENTICATED: 401,
  CODE_INVALID: 401,
  CODE_EXPIRED: 401,
  OAUTH_DENIED: 401,
  OAUTH_STATE_INVALID: 400,
  OAUTH_EMAIL_UNVERIFIED: 403,
  STAFF_NOT_INVITED: 403,
  SETUP_TOKEN_INVALID: 401,
  SETUP_EMAIL_NOT_ALLOWED: 403,
  API_KEY_INVALID: 401,
  FORBIDDEN: 403,
  INSUFFICIENT_SCOPE: 403,
  ORIGIN_NOT_ALLOWED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  OAUTH_ACCOUNT_CONFLICT: 409,
  FILE_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  CODE_COOLDOWN: 429,
  CODE_LOCKED: 429,
  // Primeiro admin já existe: o /setup fechou para sempre (Gone), com ou sem o token certo.
  SETUP_CLOSED: 410,
  PROVIDER_ERROR: 503,
  PROVIDER_REJECTED: 422,
  PROVIDER_UNAVAILABLE: 503,
  SERVICE_UNAVAILABLE: 503,
  UNKNOWN: 500,
};

export function httpStatusFor(code: ErrorCode): number {
  return ERROR_HTTP_STATUS[code] ?? 500;
}
