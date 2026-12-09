import { postJson, retryAfterOf, type HttpLlmOptions } from './http';
import type { Credential, LlmClient, LlmErrorInfo, LlmRequest, LlmResult, StopReason } from './types';

// Adaptador da OpenAI (Responses API) em HTTP puro, sem SDK e sem retry.
// Modelo do mesmo formato para Gemini: monte o corpo, chame `postJson`, normalize uso e erro.

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

interface OpenAiResponse {
  output?: { type: string; content?: { type: string; text?: string }[] }[];
  incomplete_details?: { reason?: string } | null;
  usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } | null };
}

export class OpenAiLlmClient implements LlmClient {
  readonly provider = 'openai' as const;

  constructor(private readonly options: HttpLlmOptions = {}) {}

  async complete(request: LlmRequest, credential: Credential): Promise<LlmResult> {
    const base = this.options.baseURL ?? DEFAULT_BASE_URL;
    const res = await postJson<OpenAiResponse>(`${base}/responses`, { authorization: `Bearer ${credential.apiKey}` }, buildBody(request), this.options, toOpenAiError);
    let text = '';
    let refused = false;
    for (const item of res.output ?? []) {
      if (item.type !== 'message') continue;
      for (const c of item.content ?? []) {
        if (c.type === 'refusal') refused = true;
        else if (c.type === 'output_text' && c.text) text += c.text;
      }
    }
    const reason = res.incomplete_details?.reason;
    const stopReason: StopReason = refused || reason === 'content_filter' ? 'refusal' : reason === 'max_output_tokens' ? 'max_tokens' : 'end_turn';
    const u = res.usage ?? {};
    const cached = u.input_tokens_details?.cached_tokens ?? 0;
    return {
      text,
      stopReason,
      calls: [
        {
          provider: 'openai',
          model: request.model,
          // `input_tokens` já inclui os do cache; o cache da OpenAI não cobra escrita.
          usage: { inputTokens: Math.max(0, (u.input_tokens ?? 0) - cached), outputTokens: u.output_tokens ?? 0, cacheReadTokens: cached, cacheWriteTokens: 0 },
        },
      ],
    };
  }
}

function buildBody(request: LlmRequest): Record<string, unknown> {
  // Estáveis primeiro e na mesma ordem: a OpenAI cacheia sozinha o maior prefixo repetido.
  const content = [...request.stable, request.variable].map((text) => ({ type: 'input_text', text }));
  const body: Record<string, unknown> = {
    model: request.model,
    instructions: request.system,
    input: [{ role: 'user', content }],
    max_output_tokens: request.maxTokens,
    reasoning: { effort: request.effort },
    store: false,
  };
  if (request.output.type === 'json') {
    body.text = { format: { type: 'json_schema', name: 'output', schema: request.output.schema, strict: true } };
  }
  return body;
}

/** 429 `insufficient_quota` é conta sem crédito (402 para o classificador); outro 429 é limite de taxa. */
export function toOpenAiError(status: number, body: unknown, headers: Headers): LlmErrorInfo {
  const error = (body as { error?: { type?: string; code?: string; message?: string } } | null)?.error;
  const requestId = headers.get('x-request-id') ?? undefined;
  if (status === 429 && error?.code === 'insufficient_quota') return { kind: 'http', status: 402, type: 'billing_error', requestId };
  return {
    kind: 'http',
    status,
    type: error?.code ?? error?.type,
    message: error?.message,
    // A OpenAI nem sempre manda retry-after num 429 de taxa: 0 = "repita", não "cota".
    retryAfterMs: status === 429 ? (retryAfterOf(headers) ?? 0) : retryAfterOf(headers),
    requestId,
  };
}
