import { createHash } from 'node:crypto';
import { LlmError, type Credential, type LlmClient, type LlmErrorInfo, type LlmRequest, type LlmResult, type Provider } from './types';

/**
 * LlmClient determinístico para testes e para o dev com `LLM_FAKE=1` (nunca em produção,
 * ver `from-env.ts`). Responde algo que passa no schema pedido, estima tokens (caracteres / 4)
 * e simula o cache de prompt, então o relatório de custo tem o que somar.
 *
 *   const llm = new FakeLlmClient()
 *     .respondWith('resumo', { text: 'ok' })
 *     .failWith('*', { kind: 'http', status: 529 }, 2, 'anthropic'); // queda: testa o fallback
 */
export class FakeLlmClient implements LlmClient {
  readonly requests: { request: LlmRequest; credential: Credential }[] = [];
  private readonly scripted: { call: string; provider?: Provider; result: Partial<LlmResult> | LlmErrorInfo; times: number }[] = [];
  private readonly cache = new Set<string>();

  /** `failProviders`: provedores que sempre falham com esse erro (`LLM_FAKE_FAIL=anthropic`). */
  constructor(private readonly options: { delayMs?: number; failProviders?: Partial<Record<Provider, LlmErrorInfo>> } = {}) {}

  failWith(call: string | '*', error: LlmErrorInfo, times = 1, provider?: Provider): this {
    this.scripted.push({ call, provider, result: error, times });
    return this;
  }

  respondWith(call: string | '*', result: Partial<LlmResult>, times = 1, provider?: Provider): this {
    this.scripted.push({ call, provider, result, times });
    return this;
  }

  async complete(request: LlmRequest, credential: Credential): Promise<LlmResult> {
    this.requests.push({ request, credential });
    if (this.options.delayMs) await new Promise((r) => setTimeout(r, this.options.delayMs));
    const outage = this.options.failProviders?.[request.provider];
    if (outage) throw new LlmError(outage);
    const script = this.scripted.find((s) => (s.call === '*' || s.call === request.call) && (!s.provider || s.provider === request.provider) && s.times > 0);
    if (script) script.times -= 1;
    if (script && 'kind' in script.result) throw new LlmError(script.result as LlmErrorInfo);

    const text = request.output.type === 'json' ? JSON.stringify(sample(request.output.schema)) : `[fake:${request.call}] ${request.variable.slice(0, 80)}`;
    const base: LlmResult = { text, stopReason: 'end_turn', calls: [this.usage(request, text)] };
    return { ...base, ...((script?.result ?? {}) as Partial<LlmResult>) };
  }

  private usage(request: LlmRequest, text: string): LlmResult['calls'][number] {
    const prefix = request.system + '\u0000' + request.stable.join('\u0000');
    // O schema faz parte da chave, como na API real (mudar o schema invalida o cache).
    const key = createHash('sha256').update(`${request.provider}|${request.model}|${JSON.stringify(request.output)}|${prefix}`).digest('hex');
    const stableTokens = Math.ceil(prefix.length / 4);
    const hit = this.cache.has(key);
    this.cache.add(key);
    return {
      provider: request.provider,
      model: request.model,
      usage: {
        inputTokens: Math.ceil(request.variable.length / 4),
        outputTokens: Math.ceil(text.length / 4),
        cacheReadTokens: hit ? stableTokens : 0,
        cacheWriteTokens: hit ? 0 : stableTokens,
      },
    };
  }
}

/** Valor mínimo que valida no JSON Schema (object/array/string/number/boolean/enum). */
export function sample(schema: Record<string, unknown>): unknown {
  if (Array.isArray(schema.enum)) return schema.enum[0];
  if ('const' in schema) return schema.const;
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  switch (type) {
    case 'object': {
      const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
      const required = (schema.required ?? Object.keys(props)) as string[];
      return Object.fromEntries(required.filter((k) => props[k]).map((k) => [k, sample(props[k]!)]));
    }
    case 'array': {
      const min = Number(schema.minItems ?? 0);
      return Array.from({ length: min }, () => sample((schema.items ?? {}) as Record<string, unknown>));
    }
    case 'string':
      return 'x'.repeat(Number(schema.minLength ?? 1));
    case 'number':
    case 'integer':
      return Number(schema.minimum ?? 0);
    case 'boolean':
      return false;
    default:
      return null;
  }
}
