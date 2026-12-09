import Anthropic from '@anthropic-ai/sdk';
import { LlmError, parseRetryAfter, type Credential, type LlmClient, type LlmRequest, type LlmResult, type Usage } from './types';

// Adaptador da Anthropic sobre @anthropic-ai/sdk.
// Por quê SDK aqui e HTTP puro nos outros: o SDK da Anthropic resolve streaming longo
// (`messages.stream().finalMessage()`) e já tipa os erros; OpenAI e Gemini cabem num `postJson`.
//
// - Um client por chamada, com a chave da credencial (chave por workspace/cliente). Sem
//   client global e sem ANTHROPIC_API_KEY lido aqui: quem escolhe a chave é `from-env.ts`
//   ou o cofre de credenciais.
// - `maxRetries: 0`: quem repete é `route.ts`, com o classificador. Repetição em dois lugares
//   multiplica a espera e esconde 429 de cota.

export class AnthropicLlmClient implements LlmClient {
  readonly provider = 'anthropic' as const;

  constructor(private readonly options: { timeoutMs?: number; baseURL?: string; fetch?: typeof fetch } = {}) {}

  async complete(request: LlmRequest, credential: Credential): Promise<LlmResult> {
    const client = new Anthropic({
      apiKey: credential.apiKey,
      maxRetries: 0,
      timeout: this.options.timeoutMs ?? 15 * 60_000,
      ...(this.options.baseURL ? { baseURL: this.options.baseURL } : {}),
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
    });
    const params = buildParams(request);
    let message: Anthropic.Message;
    try {
      message = request.stream ? await client.messages.stream(params).finalMessage() : await client.messages.create(params);
    } catch (err) {
      throw toLlmError(err);
    }
    const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    return {
      text,
      stopReason: message.stop_reason ?? 'end_turn',
      calls: [{ provider: 'anthropic', model: request.model, usage: usageOf(message) }],
    };
  }
}

export function buildParams(request: LlmRequest): Anthropic.MessageCreateParamsNonStreaming {
  const cache = { type: 'ephemeral' as const };
  // Breakpoint no fim do prefixo estável: no último bloco `stable`, ou no system quando não há.
  const system: Anthropic.TextBlockParam[] = [
    { type: 'text', text: request.system, ...(request.stable.length === 0 ? { cache_control: cache } : {}) },
  ];
  const content: Anthropic.TextBlockParam[] = request.stable.map((text, i) => ({
    type: 'text' as const,
    text,
    ...(i === request.stable.length - 1 ? { cache_control: cache } : {}),
  }));
  content.push({ type: 'text', text: request.variable });

  return {
    model: request.model,
    max_tokens: request.maxTokens,
    system,
    messages: [{ role: 'user', content }],
    // Sem `thinking`: nos modelos atuais o padrão já é adaptativo. Profundidade = `effort`.
    output_config: {
      effort: request.effort,
      ...(request.output.type === 'json' ? { format: { type: 'json_schema' as const, schema: request.output.schema } } : {}),
    },
  };
}

function usageOf(message: Anthropic.Message): Usage {
  const u = message.usage;
  return {
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  };
}

/** Erro do SDK → LlmError. A mensagem segue só para o classificador. */
export function toLlmError(err: unknown): unknown {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new LlmError({ kind: 'timeout' });
  if (err instanceof Anthropic.APIConnectionError) return new LlmError({ kind: 'connection' });
  if (err instanceof Anthropic.APIError) {
    const body = err.error as { error?: { type?: string; message?: string } } | undefined;
    return new LlmError({
      kind: 'http',
      status: err.status,
      type: body?.error?.type,
      message: body?.error?.message ?? err.message,
      retryAfterMs: parseRetryAfter(err.headers?.get?.('retry-after') ?? null),
      requestId: err.requestID ?? undefined,
    });
  }
  return err;
}
