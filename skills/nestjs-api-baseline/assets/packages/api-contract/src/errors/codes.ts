/**
 * Catálogo único de códigos de erro da API. O cliente recebe o código, nunca uma frase: a tela
 * traduz. Código novo entra aqui, ganha status em `http-status.ts` (o typecheck exige) e
 * tradução no front (o teste de catálogo do front exige).
 */
export const ERROR_CODES = [
  // validação
  'VALIDATION_FAILED',
  'INVALID_EMAIL',
  'INVALID_CODE',
  'TOKEN_INVALID',
  'FILE_TYPE_UNSUPPORTED',
  'IMAGE_INVALID',
  // autenticação e acesso
  'UNAUTHENTICATED',
  'CODE_INVALID',
  'CODE_EXPIRED',
  'OAUTH_DENIED',
  'OAUTH_STATE_INVALID',
  'OAUTH_EMAIL_UNVERIFIED',
  'STAFF_NOT_INVITED',
  'SETUP_TOKEN_INVALID',
  'SETUP_EMAIL_NOT_ALLOWED',
  'API_KEY_INVALID',
  'FORBIDDEN',
  'INSUFFICIENT_SCOPE',
  'ORIGIN_NOT_ALLOWED',
  'NOT_FOUND',
  // conflito e limites
  'CONFLICT',
  'OAUTH_ACCOUNT_CONFLICT',
  'FILE_TOO_LARGE',
  'RATE_LIMITED',
  'CODE_COOLDOWN',
  'CODE_LOCKED',
  'SETUP_CLOSED',
  // terceiros e indisponibilidade
  'PROVIDER_ERROR',
  'PROVIDER_REJECTED',
  'PROVIDER_UNAVAILABLE',
  'SERVICE_UNAVAILABLE',
  'UNKNOWN',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}
