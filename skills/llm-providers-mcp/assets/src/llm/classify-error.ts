import type { LlmError, LlmErrorInfo } from './types';

// O ÚNICO lugar onde erro de provedor vira decisão. Etapas, worker e rotas não olham status HTTP.

/** Códigos estáveis: o app grava e traduz; nunca frases. */
export type LlmErrorCode =
  | 'CREDENTIAL_INVALID'
  | 'CREDENTIAL_EXHAUSTED'
  | 'RATE_LIMITED'
  | 'API_UNAVAILABLE'
  | 'API_CONNECTION_ERROR'
  | 'API_TIMEOUT'
  | 'BAD_REQUEST'
  | 'MODEL_NOT_FOUND';

export interface RetryLimits {
  maxTries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY: RetryLimits = { maxTries: 4, baseDelayMs: 2_000, maxDelayMs: 60_000 };

export type ErrorDecision =
  /** A chave não serve (inválida ou sem crédito): marque a credencial e pare de usá-la. */
  | { action: 'pause_credential'; credentialStatus: 'invalid' | 'exhausted'; code: LlmErrorCode }
  /** Transitório: tente de novo no mesmo provedor depois de `delayMs`. */
  | { action: 'retry'; code: LlmErrorCode; delayMs: number }
  /** A chamada é opcional e o recurso está desligado na conta: siga sem ela, com aviso. */
  | { action: 'skip'; warning: string }
  /** Nosso pedido está errado (ou as tentativas acabaram): outro provedor não resolve. */
  | { action: 'fail'; code: LlmErrorCode };

/**
 * | Situação                                                 | Decisão                        |
 * |----------------------------------------------------------|--------------------------------|
 * | 401, 403                                                 | credencial inválida, pausar    |
 * | 402, 400 "spend/usage limit", 429 SEM retry-after         | credencial esgotada, pausar    |
 * | 429 com retry-after, 408, 5xx, 529, conexão, timeout      | repetir com backoff            |
 * | 400 que `skippable` reconhece (recurso desligado)         | pular com aviso                |
 * | outro 400, 404, 413                                       | falhar                         |
 *
 * 429 sem retry-after é limite de gasto: continua falhando até alguém liberar a conta.
 * Repetir só queima tentativas e esconde o problema.
 */
export function classifyLlmError(
  err: LlmError,
  ctx: { tries: number; limits?: RetryLimits; skippable?: (msg: string) => string | null; jitter?: () => number },
): ErrorDecision {
  const limits = ctx.limits ?? DEFAULT_RETRY;
  const { kind, status } = err.info;
  const msg = (err.info.message ?? '').toLowerCase();

  if (kind === 'http') {
    if (status === 401 || status === 403) return { action: 'pause_credential', credentialStatus: 'invalid', code: 'CREDENTIAL_INVALID' };
    if (status === 402) return { action: 'pause_credential', credentialStatus: 'exhausted', code: 'CREDENTIAL_EXHAUSTED' };
    if (status === 400 && isSpendLimit(msg)) return { action: 'pause_credential', credentialStatus: 'exhausted', code: 'CREDENTIAL_EXHAUSTED' };
    if (status === 429 && (err.info.retryAfterMs === undefined || err.info.retryAfterMs === null)) {
      return { action: 'pause_credential', credentialStatus: 'exhausted', code: 'CREDENTIAL_EXHAUSTED' };
    }
    if (status === 400 && ctx.skippable) {
      const warning = ctx.skippable(msg);
      if (warning) return { action: 'skip', warning };
    }
  }

  const transient = transientCode(err.info);
  if (transient) {
    if (ctx.tries + 1 >= limits.maxTries) return { action: 'fail', code: transient };
    return { action: 'retry', code: transient, delayMs: backoffMs(ctx.tries, err.info.retryAfterMs ?? null, limits, ctx.jitter) };
  }
  if (status === 404) return { action: 'fail', code: 'MODEL_NOT_FOUND' };
  return { action: 'fail', code: 'BAD_REQUEST' };
}

/**
 * Pode tentar o próximo provedor da rota? Decidido depois de `classifyLlmError`:
 * - `credential`: a chave deste provedor não serve; marque a credencial, não o app inteiro.
 * - `provider`: o provedor está caindo (5xx/529) ou um transitório esgotou as tentativas;
 *   ele entra em cooldown.
 * null: recusa, 400, 404. É o pedido ou o conteúdo, e outro provedor não resolve.
 */
export function fallbackReason(err: LlmError, decision: ErrorDecision): 'credential' | 'provider' | null {
  if (decision.action === 'pause_credential') return 'credential';
  const { kind, status } = err.info;
  if (kind === 'http' && status !== undefined && status >= 500) return 'provider';
  if (decision.action === 'fail' && transientCode(err.info)) return 'provider';
  return null;
}

/** Exponencial com teto, e nunca menos que o `retry-after` que o provedor pediu. */
export function backoffMs(tries: number, retryAfterMs: number | null, limits: RetryLimits = DEFAULT_RETRY, jitter: () => number = () => 0.8 + Math.random() * 0.4): number {
  const exp = Math.min(limits.baseDelayMs * 2 ** tries, limits.maxDelayMs);
  return Math.max(Math.round(exp * jitter()), retryAfterMs ?? 0);
}

function transientCode(info: LlmErrorInfo): LlmErrorCode | null {
  if (info.kind === 'connection') return 'API_CONNECTION_ERROR';
  if (info.kind === 'timeout') return 'API_TIMEOUT';
  if (info.status === 429) return 'RATE_LIMITED';
  if (info.status === 408 || info.status === 504) return 'API_TIMEOUT';
  if (info.status !== undefined && info.status >= 500) return 'API_UNAVAILABLE'; // inclui 529 (overloaded)
  return null;
}

// Alguns provedores só distinguem esses 400 pelo texto. O casamento de texto fica preso aqui.
function isSpendLimit(msg: string): boolean {
  return /(spend|spending|usage)\s+limit/.test(msg) || /reached your specified api usage limits/.test(msg);
}
