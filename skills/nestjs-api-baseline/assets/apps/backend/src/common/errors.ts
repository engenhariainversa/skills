import { GraphQLError } from 'graphql';
import { isErrorCode, type ErrorCode } from '@repo/api-contract/errors';

/**
 * Erro esperado, voltado ao cliente. A mensagem é o próprio código: quem traduz é o front.
 * `extra` vai em `extensions` (ex.: `retryInSeconds`), nunca dado sensível.
 */
export class AppError extends GraphQLError {
  constructor(code: ErrorCode, extra: Record<string, unknown> = {}) {
    super(code, { extensions: { ...extra, code } });
  }

  get code(): ErrorCode {
    return this.extensions.code as ErrorCode;
  }
}

/** Erros do Apollo que o cliente precisa ver como estão (query malformada, variável errada). */
const CLIENT_FACING_APOLLO_CODES = new Set(['GRAPHQL_PARSE_FAILED', 'GRAPHQL_VALIDATION_FAILED', 'BAD_USER_INPUT']);

/**
 * `formatError` do GraphQLModule: última barreira antes da resposta. Código fora do catálogo
 * vira `UNKNOWN` sem mensagem (erro do Prisma traz caminho, SQL, às vezes o valor da variável).
 * Stacktrace nunca sai.
 */
export function formatGraphQLError(formatted: {
  message: string;
  extensions?: Record<string, unknown>;
  path?: readonly (string | number)[];
}) {
  const ext = { ...(formatted.extensions ?? {}) };
  const code = typeof ext.code === 'string' ? ext.code : undefined;
  if (code && CLIENT_FACING_APOLLO_CODES.has(code)) {
    return { message: formatted.message, path: formatted.path, extensions: { code: 'VALIDATION_FAILED' } };
  }
  if (!isErrorCode(code)) {
    return { message: 'UNKNOWN', path: formatted.path, extensions: { code: 'UNKNOWN' } };
  }
  delete ext.stacktrace;
  delete ext.originalError;
  return { message: code, path: formatted.path, extensions: ext };
}
