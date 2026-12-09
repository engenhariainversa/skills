import { classifyLlmError, DEFAULT_RETRY, fallbackReason, type ErrorDecision, type LlmErrorCode, type RetryLimits } from './classify-error';
import { LlmError, type Credential, type LlmCallUsage, type LlmClient, type LlmRequest, type LlmResult, type Provider, type Usage } from './types';

// Rota = lista ordenada de (provedor, modelo). Repete no mesmo provedor enquanto o
// classificador mandar; passa para o próximo quando a credencial não serve ou o provedor caiu;
// grava o custo de CADA chamada, inclusive as que falharam depois de cobrar.

export interface RouteTarget {
  provider: Provider;
  model: string;
}

/** Cooldown por provedor (e por workspace, se a chave for do cliente). Guarde no banco, não em memória: vários workers. */
export interface ProviderCooldowns {
  list(scope: string): Promise<Partial<Record<Provider, Date>>>;
  markUnavailable(scope: string, provider: Provider, until: Date, code: LlmErrorCode): Promise<void>;
}

/** Preço em USD por milhão de tokens. Vem de config (env, tabela no banco), nunca do código. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface RouteDeps {
  llm: LlmClient;
  credentials: Partial<Record<Provider, Credential>>;
  cooldowns?: ProviderCooldowns;
  /** Escopo do cooldown: id do workspace, ou 'global'. */
  scope: string;
  prices: (model: string) => ModelPrice | null;
  /** Grava uma linha por chamada (provedor, modelo, tokens, custo). `priceKnown=false` → aviso PRICE_UNKNOWN. */
  recordCall: (call: LlmCallUsage & { requestName: string; costUsd: number; priceKnown: boolean }) => Promise<void>;
  /** A credencial não serve: marque no banco e avise o dono. */
  markCredential?: (credential: Credential, status: 'invalid' | 'exhausted') => Promise<void>;
  limits?: RetryLimits & { cooldownMs: number };
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

export class LlmRouteFailed extends Error {
  constructor(readonly code: LlmErrorCode | 'CREDENTIAL_MISSING' | 'MODEL_REFUSAL' | 'OUTPUT_TRUNCATED') {
    super(code);
    this.name = 'LlmRouteFailed';
  }
}

export function costUsd(usage: Usage, price: ModelPrice | null): number {
  if (!price) return 0;
  const m = 1_000_000;
  return (usage.inputTokens * price.input + usage.outputTokens * price.output + usage.cacheReadTokens * price.cacheRead + usage.cacheWriteTokens * price.cacheWrite) / m;
}

export async function completeWithRoute(
  route: RouteTarget[],
  base: Omit<LlmRequest, 'provider' | 'model'>,
  deps: RouteDeps,
): Promise<LlmResult & { provider: Provider; model: string }> {
  const limits = deps.limits ?? { ...DEFAULT_RETRY, cooldownMs: 5 * 60_000 };
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => new Date());
  const cooling = (await deps.cooldowns?.list(deps.scope)) ?? {};
  const candidates = route.filter((t) => deps.credentials[t.provider] && !(cooling[t.provider] && cooling[t.provider]! > now()));
  // Todos em cooldown? Tente o primeiro com credencial mesmo assim: melhor que falhar sem tentar.
  const targets = candidates.length ? candidates : route.filter((t) => deps.credentials[t.provider]).slice(0, 1);
  if (!targets.length) throw new LlmRouteFailed('CREDENTIAL_MISSING');

  let last: { err: LlmError; decision: ErrorDecision } | null = null;
  for (const target of targets) {
    const credential = deps.credentials[target.provider]!;
    const request: LlmRequest = { ...base, provider: target.provider, model: target.model };
    for (let tries = 0; ; tries++) {
      try {
        const result = await deps.llm.complete(request, credential);
        await record(deps, base.call, result.calls);
        if (result.stopReason === 'refusal') throw new LlmRouteFailed('MODEL_REFUSAL');
        if (result.stopReason === 'max_tokens') throw new LlmRouteFailed('OUTPUT_TRUNCATED');
        return { ...result, provider: target.provider, model: target.model };
      } catch (err) {
        if (!(err instanceof LlmError)) throw err;
        const decision = classifyLlmError(err, { tries, limits });
        last = { err, decision };
        if (decision.action === 'retry') {
          await sleep(decision.delayMs);
          continue;
        }
        if (decision.action === 'skip') throw err; // quem chamou decide (chamada opcional)
        const reason = fallbackReason(err, decision);
        if (!reason) throw new LlmRouteFailed(decision.code);
        if (decision.action === 'pause_credential') await deps.markCredential?.(credential, decision.credentialStatus);
        else await deps.cooldowns?.markUnavailable(deps.scope, target.provider, new Date(now().getTime() + limits.cooldownMs), decision.code);
        break; // próximo provedor
      }
    }
  }
  const d = last?.decision;
  throw new LlmRouteFailed(d && 'code' in d ? d.code : 'API_UNAVAILABLE');
}

async function record(deps: RouteDeps, requestName: string, calls: LlmCallUsage[]) {
  for (const call of calls) {
    const price = deps.prices(call.model);
    // Custo por chamada, com o modelo DA chamada. Nunca recalcule depois pelo modelo da etapa (pitfall 2).
    await deps.recordCall({ ...call, requestName, costUsd: costUsd(call.usage, price), priceKnown: price !== null });
  }
}
