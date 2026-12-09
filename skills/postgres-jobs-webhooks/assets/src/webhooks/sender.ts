import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { JobOutcome } from '../queue/worker';
import { SsrfBlockedError, safeLookup, validateUrl, type HostResolver } from './url-safety';

/**
 * Um POST de webhook para URL não confiável:
 * - valida a URL de novo (IP literal não passa pelo lookup);
 * - conecta só no endereço que o `safeLookup` conferiu; `agent: false` (sem socket reaproveitado);
 * - não segue redirect (3xx é falha definitiva);
 * - prazo TOTAL (conexão + envio + resposta), não só ociosidade do socket;
 * - guarda no máximo RESPONSE_MAX_BYTES da resposta e destrói o socket.
 * Não loga nada: a URL e o corpo podem carregar segredo do integrador.
 */
export const SEND_TIMEOUT_MS = 10_000;
export const RESPONSE_MAX_BYTES = 1024;

export type SendResult =
  | { ok: true; statusCode: number; responseBody: string }
  | { ok: false; statusCode: number | null; error: string; responseBody: string | null };

export interface SendInput {
  url: string;
  body: string;
  headers: Record<string, string>;
  timeoutMs?: number;
}

export interface WebhookSender {
  send(input: SendInput): Promise<SendResult>;
}

/** Erros de transporte que valem nova tentativa. DNS entra: falha de resolução costuma passar. */
const RETRYABLE_ERRORS = new Set(['timeout', 'network', 'ECONNRESET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN']);

/**
 * 2xx entregue; 5xx, 408, 429, timeout, rede e DNS repetem; qualquer outra resposta (4xx,
 * 3xx) e URL recusada (ssrf_blocked, url_invalid) desistem: repetir não muda nada.
 */
export function classifyAttempt(result: SendResult): JobOutcome {
  if (result.ok) return { kind: 'done' };
  const code = result.statusCode;
  if (code !== null) {
    return code >= 500 || code === 408 || code === 429 ? { kind: 'retry', error: result.error } : { kind: 'fail', error: result.error };
  }
  return RETRYABLE_ERRORS.has(result.error) ? { kind: 'retry', error: result.error } : { kind: 'fail', error: result.error };
}

export class SafeWebhookSender implements WebhookSender {
  constructor(private readonly opts: { allowPrivate: boolean; resolve?: HostResolver }) {}

  send(input: SendInput): Promise<SendResult> {
    const { body, headers, timeoutMs = SEND_TIMEOUT_MS } = input;
    const checked = validateUrl(input.url, { allowPrivate: this.opts.allowPrivate });
    if (!checked.ok) return Promise.resolve({ ok: false, statusCode: null, error: 'url_invalid', responseBody: null });
    const url = checked.url;
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;

    return new Promise<SendResult>((resolve) => {
      let settled = false;
      let statusCode: number | null = null;
      let req: ClientRequest | undefined;
      let res: IncomingMessage | undefined;

      const finish = (result: SendResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        res?.destroy();
        req?.destroy();
        resolve(result);
      };
      const fail = (error: string, responseBody: string | null = null) => finish({ ok: false, statusCode, error, responseBody });
      const deadline = setTimeout(() => fail('timeout'), timeoutMs);

      try {
        req = request(url, {
          method: 'POST',
          headers: { ...withoutFraming(headers), 'Content-Length': String(Buffer.byteLength(body)) },
          lookup: safeLookup({ allowPrivate: this.opts.allowPrivate }, this.opts.resolve),
          agent: false,
        });
      } catch (err) {
        fail(errorCode(err));
        return;
      }

      req.on('error', (err) => fail(err instanceof SsrfBlockedError ? 'ssrf_blocked' : errorCode(err)));
      req.on('response', (response) => {
        res = response;
        statusCode = response.statusCode ?? null;
        const code = statusCode ?? 0;
        if (code >= 300 && code < 400) {
          fail(`http_${code}`); // redirect nunca é seguido
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const done = () => {
          const text = sanitize(Buffer.concat(chunks, size).toString('utf8'));
          if (code >= 200 && code < 300) finish({ ok: true, statusCode: code, responseBody: text });
          else fail(`http_${code}`, text);
        };
        response.on('data', (chunk: Buffer) => {
          if (settled) return;
          const piece = chunk.subarray(0, RESPONSE_MAX_BYTES - size);
          chunks.push(piece);
          size += piece.length;
          if (size >= RESPONSE_MAX_BYTES) done();
        });
        response.on('end', done);
        response.on('error', (err) => fail(errorCode(err)));
      });
      req.end(body);
    });
  }
}

/** O Postgres recusa \u0000 em text: uma gravação que falha no caminho do 2xx viraria retry eterno. */
function sanitize(body: string): string {
  // eslint-disable-next-line no-control-regex
  return body.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function withoutFraming(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([n]) => !/^(content-length|transfer-encoding|host)$/i.test(n)));
}

function errorCode(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === 'string' && code.length > 0 ? code : 'network';
}
