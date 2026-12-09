import { LlmError, parseRetryAfter, type LlmErrorInfo } from './types';

export interface HttpLlmOptions {
  timeoutMs?: number;
  baseURL?: string;
  /** Injetável nos testes (fetch falso que devolve respostas gravadas). */
  fetch?: typeof fetch;
}

export const DEFAULT_TIMEOUT_MS = 15 * 60_000;

/**
 * Um POST JSON ao provedor, sem SDK e sem retry (quem repete é o `route.ts`, com o classificador).
 * Rede e timeout viram LlmError; erro HTTP passa por `toError`, que traduz o corpo do provedor
 * para o vocabulário de `classifyLlmError`. A chave só viaja em `headers`, nunca num erro.
 */
export async function postJson<T>(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  options: HttpLlmOptions,
  toError: (status: number, body: unknown, headers: Headers) => LlmErrorInfo,
): Promise<T> {
  const doFetch = options.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (err) {
    const name = (err as Error)?.name;
    throw new LlmError({ kind: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'connection' });
  }
  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch (err) {
    const name = (err as Error)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') throw new LlmError({ kind: 'timeout' });
    // Corpo ilegível num 2xx é culpa do provedor: trate como 502 (transitório).
    if (res.ok) throw new LlmError({ kind: 'http', status: 502 });
  }
  if (!res.ok) throw new LlmError(toError(res.status, parsed, res.headers));
  return parsed as T;
}

export function retryAfterOf(headers: Headers): number | null {
  return parseRetryAfter(headers.get('retry-after'));
}
