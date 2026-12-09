// Contrato neutro de LLM. As etapas do app montam LlmRequest e leem LlmResult; só o adaptador
// conhece a API do provedor. Nada aqui importa SDK.

export const PROVIDERS = ['anthropic', 'openai', 'gemini'] as const;
export type Provider = (typeof PROVIDERS)[number];

export function isProvider(value: unknown): value is Provider {
  return typeof value === 'string' && (PROVIDERS as readonly string[]).includes(value);
}

/** Subconjunto comum de "esforço de raciocínio"; cada adaptador traduz para a sua API. */
export type Effort = 'low' | 'medium' | 'high';

/**
 * Modelos padrão. Só ids; preço NUNCA fica no código (vem de config, ver `route.ts`).
 * Troque por env (`LLM_MODEL`, `LLM_MODEL_FAST`) sem mexer aqui.
 */
export const DEFAULT_MODELS: Record<Provider, { main: string; fast: string; cheap: string }> = {
  anthropic: { main: 'claude-opus-5-5', fast: 'claude-sonnet-5-5', cheap: 'claude-haiku-5-5' },
  openai: { main: '<modelo-openai>', fast: '<modelo-openai-rapido>', cheap: '<modelo-openai-barato>' },
  gemini: { main: '<modelo-gemini>', fast: '<modelo-gemini-rapido>', cheap: '<modelo-gemini-barato>' },
};

/**
 * Uma chamada de modelo, sem transporte. Layout pensado para cache de prompt:
 * - `system` + `stable` formam o prefixo (instruções, perfil, documento-fonte). O breakpoint
 *   de cache vai depois do último bloco estável. Mesma ordem e mesmos bytes a cada chamada.
 * - `variable` (a tarefa, dados do usuário, data de hoje) vem sempre por último.
 * - `output`: mudar o schema de saída invalida o cache (pitfall 1). Chamadas que dividem
 *   prefixo dividem também o schema.
 */
export interface LlmRequest {
  /** Nome estável da chamada ("resumo", "classificar"): roteia o fake e agrupa o custo. */
  call: string;
  provider: Provider;
  model: string;
  maxTokens: number;
  effort: Effort;
  system: string;
  stable: string[];
  variable: string;
  output: { type: 'text' } | { type: 'json'; schema: Record<string, unknown> };
  /** Saída longa precisa de streaming (o SDK recusa chamada síncrona que pode passar de ~10 min). */
  stream: boolean;
}

export type StopReason = 'end_turn' | 'max_tokens' | 'refusal' | 'pause_turn' | 'stop_sequence' | 'tool_use' | (string & {});

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** Uma requisição HTTP feita. Repetição e fallback geram entradas novas: custo é por chamada. */
export interface LlmCallUsage {
  provider: Provider;
  model: string;
  usage: Usage;
}

export interface LlmResult {
  /** Texto final (JSON em texto quando `output.type === 'json'`). */
  text: string;
  stopReason: StopReason;
  calls: LlmCallUsage[];
}

export interface Credential {
  provider: Provider;
  apiKey: string;
  /** Id da credencial no banco, quando a chave é por workspace; para marcar inválida/esgotada. */
  credentialId?: string;
}

export interface LlmClient {
  complete(request: LlmRequest, credential: Credential): Promise<LlmResult>;
}

/**
 * Erro do provedor normalizado pelo adaptador. `message` só é lido pelo classificador (alguns
 * 400 só se distinguem pelo texto); nunca vai para log nem banco. A chave nunca entra aqui.
 */
export interface LlmErrorInfo {
  kind: 'http' | 'connection' | 'timeout';
  status?: number;
  type?: string;
  message?: string;
  /** `retry-after` já convertido em ms; null = cabeçalho ausente. */
  retryAfterMs?: number | null;
  requestId?: string;
}

export class LlmError extends Error {
  constructor(readonly info: LlmErrorInfo) {
    super(`llm ${info.kind}${info.status ? ` ${info.status}` : ''}${info.type ? ` ${info.type}` : ''}`);
    this.name = 'LlmError';
  }
}

/** `retry-after` em segundos ou data HTTP → ms. */
export function parseRetryAfter(value: string | null | undefined): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}
