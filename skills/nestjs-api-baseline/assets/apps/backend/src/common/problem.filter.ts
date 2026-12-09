import { Catch, HttpException, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { httpStatusFor, type ErrorCode } from '@repo/api-contract/errors';
import { AppError } from './errors';

/** Segundos que um 503 pede para o cliente esperar. */
export const RETRY_AFTER_SECONDS = 10;
/** Página da documentação de erros; o `type` do problem aponta para a âncora do código. */
const PROBLEM_TYPE_BASE = 'https://<dominio>/docs/erros#';
/** Chaves do problem que um `extra` do AppError nunca sobrescreve. */
const RESERVED = new Set(['type', 'title', 'status', 'code', 'detail', 'requestId']);

export interface Problem {
  type: string;
  title: string;
  status: number;
  code: ErrorCode;
  requestId?: string;
  [extra: string]: unknown;
}

/**
 * `PROVIDER_ERROR` nunca sai como está: 4xx do provedor = ele recusou o que mandamos
 * (`PROVIDER_REJECTED`, 422, repetir não adianta); o resto = está fora (`PROVIDER_UNAVAILABLE`, 503).
 * Quem lança põe o status do provedor em `extensions.providerStatus`.
 */
function codeOf(exception: unknown): ErrorCode {
  if (exception instanceof AppError) {
    if (exception.code !== 'PROVIDER_ERROR') return exception.code;
    const status = exception.extensions.providerStatus;
    return typeof status === 'number' && status >= 400 && status < 500 ? 'PROVIDER_REJECTED' : 'PROVIDER_UNAVAILABLE';
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    if (status === 400) return 'VALIDATION_FAILED';
    if (status === 401) return 'UNAUTHENTICATED';
    if (status === 403) return 'FORBIDDEN';
    if (status === 404) return 'NOT_FOUND';
    if (status === 413) return 'FILE_TOO_LARGE';
    if (status === 429) return 'RATE_LIMITED';
  }
  return 'UNKNOWN';
}

export function problemOf(exception: unknown, requestId?: string): Problem {
  const code = codeOf(exception);
  const problem: Problem = { type: `${PROBLEM_TYPE_BASE}${code}`, title: code, status: httpStatusFor(code), code };
  if (exception instanceof AppError) {
    for (const [key, value] of Object.entries(exception.extensions)) if (!RESERVED.has(key)) problem[key] = value;
  }
  if (requestId) problem.requestId = requestId;
  return problem;
}

/**
 * Filtro das rotas REST: RFC 9457 (`application/problem+json`) com `code` estável e `requestId`.
 * Registre só no módulo REST (`APP_FILTER` num módulo carrega para tudo; use `@UseFilters` nos
 * controllers ou `app.useGlobalFilters` se a API for só REST).
 */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<{ requestId?: string }>();
    const res = http.getResponse<{
      headersSent?: boolean;
      end(): void;
      setHeader(name: string, value: string): unknown;
      status(code: number): { type(mime: string): { json(body: unknown): void } };
    }>();
    const problem = problemOf(exception, req.requestId);
    if (problem.status >= 500) {
      // Nome e código só. Mensagem de erro de terceiro pode carregar segredo ou dado pessoal.
      const name = exception instanceof Error ? exception.constructor.name : typeof exception;
      this.logger.error(`${name} (${problem.code}) requestId=${problem.requestId ?? '-'}`);
    }
    if (res.headersSent) return void res.end();
    if (problem.status === 503) res.setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
    res.status(problem.status).type('application/problem+json').json(problem);
  }
}
