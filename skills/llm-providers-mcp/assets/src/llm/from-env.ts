import { AnthropicLlmClient } from './anthropic';
import { FakeLlmClient } from './fake';
import { OpenAiLlmClient } from './openai';
import { DEFAULT_MODELS, isProvider, PROVIDERS, type Credential, type LlmClient, type Provider } from './types';

// Escolha do provedor por env, para app com UMA chave da casa. (Chave por cliente/workspace:
// guarde no banco cifrada e monte o Credential de lá; o resto do fluxo é igual.)
//
//   LLM_PROVIDER=anthropic|openai|gemini   (padrão anthropic)
//   ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY
//   LLM_MODEL, LLM_MODEL_FAST              (opcionais; padrão em DEFAULT_MODELS)
//   LLM_FAKE=1                             (dev e testes; recusado em produção)
//   LLM_FAKE_FAIL=anthropic,openai         (dev: o fake responde 529 nesses, para ver o fallback)

const KEY_ENV: Record<Provider, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
};

/** Erro de configuração: a mensagem diz QUAL variável falta. Vira 503 "IA indisponível". */
export class LlmNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmNotConfiguredError';
  }
}

export function providerFromEnv(env: NodeJS.ProcessEnv = process.env): Provider {
  const raw = (env.LLM_PROVIDER || 'anthropic').trim().toLowerCase();
  if (!isProvider(raw)) throw new LlmNotConfiguredError(`LLM_PROVIDER inválido: ${raw} (use ${PROVIDERS.join(', ')}).`);
  return raw;
}

/**
 * A função de IA está ligada? Use para esconder o botão / pular a etapa sem quebrar o app.
 * Nunca lança: config errada = desligada (o erro detalhado aparece em `llmFromEnv`).
 */
export function llmEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.LLM_FAKE === '1') return env.NODE_ENV !== 'production';
  try {
    return Boolean(env[KEY_ENV[providerFromEnv(env)]]);
  } catch {
    return false;
  }
}

export interface LlmSetup {
  client: LlmClient;
  credential: Credential;
  models: { main: string; fast: string };
  fake: boolean;
}

export function llmFromEnv(env: NodeJS.ProcessEnv = process.env): LlmSetup {
  const provider = providerFromEnv(env);
  const models = { main: env.LLM_MODEL || DEFAULT_MODELS[provider].main, fast: env.LLM_MODEL_FAST || DEFAULT_MODELS[provider].fast };

  if (env.LLM_FAKE === '1') {
    if (env.NODE_ENV === 'production') throw new LlmNotConfiguredError('LLM_FAKE não pode ser ligado em produção.');
    const fail = (env.LLM_FAKE_FAIL ?? '').split(',').map((p) => p.trim()).filter(isProvider);
    const client = new FakeLlmClient({
      delayMs: Number(env.LLM_FAKE_DELAY_MS) || 0,
      failProviders: Object.fromEntries(fail.map((p) => [p, { kind: 'http' as const, status: 529, type: 'overloaded_error' }])),
    });
    return { client, credential: { provider, apiKey: 'fake' }, models, fake: true };
  }

  const keyVar = KEY_ENV[provider];
  const apiKey = env[keyVar];
  if (!apiKey) throw new LlmNotConfiguredError(`IA indisponível: ${keyVar} não configurada (LLM_PROVIDER=${provider}).`);
  return { client: clientFor(provider), credential: { provider, apiKey }, models, fake: false };
}

function clientFor(provider: Provider): LlmClient {
  switch (provider) {
    case 'anthropic':
      return new AnthropicLlmClient();
    case 'openai':
      return new OpenAiLlmClient();
    case 'gemini':
      // Mesmo molde do openai.ts: corpo próprio + postJson + toGeminiError.
      throw new LlmNotConfiguredError('Adaptador gemini ainda não implementado neste app.');
  }
}
