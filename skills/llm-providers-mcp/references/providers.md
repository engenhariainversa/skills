# Camada de provedor

## Arquivos (`assets/src/llm/`)

| Arquivo | O que faz |
|---|---|
| `types.ts` | `LlmRequest`, `LlmResult`, `Usage`, `Credential`, `LlmClient`, `LlmError`, `DEFAULT_MODELS`, `parseRetryAfter` |
| `classify-error.ts` | `classifyLlmError`, `fallbackReason`, `backoffMs`: o único lugar que olha status HTTP |
| `http.ts` | `postJson`: POST JSON sem SDK e sem retry, erro de rede/timeout vira `LlmError` |
| `anthropic.ts` | adaptador sobre `@anthropic-ai/sdk` (`maxRetries: 0`), cache no fim do prefixo, `output_config` |
| `openai.ts` | adaptador da Responses API em HTTP puro; molde para o de Gemini |
| `fake.ts` | `FakeLlmClient` determinístico, roteirizável, com cache simulado |
| `from-env.ts` | `llmFromEnv`, `llmEnabled`, `LlmNotConfiguredError` |
| `route.ts` | `completeWithRoute`: repete, faz fallback com cooldown, grava custo por chamada |

## Por que o request é `system` / `stable` / `variable`

Cache de prompt é por prefixo. Qualquer byte diferente invalida tudo o que vem depois. O request neutro força a ordem certa:

```
system      instruções fixas da chamada (versionadas: promptId + versão no log)
stable[]    contexto que se repete entre chamadas: perfil, documento-fonte, catálogo
            ── breakpoint de cache aqui (Anthropic: cache_control no último bloco) ──
variable    a tarefa, os dados do usuário, a data de hoje, o id do pedido
```

- Anthropic: `cache_control: { type: 'ephemeral' }` no último bloco estável (ou no system, se não houver estável). Prefixo curto demais não é cacheado, sem erro.
- OpenAI: cacheia sozinha o maior prefixo repetido. Basta manter a ordem.
- Saída estruturada: o schema faz parte do que é cacheado (pitfall 1).
- Confira: `usage.cacheReadTokens` > 0 na segunda chamada. Zero repetido = algo variável no prefixo (data, id, JSON com chaves fora de ordem).

## Escolha por env e função desligável

`from-env.ts` mapeia provedor → variável da chave. O erro diz a variável, não "configuração inválida":

```
IA indisponível: OPENAI_API_KEY não configurada (LLM_PROVIDER=openai).
```

`llmEnabled()` nunca lança. A tela esconde o botão, o job pula a etapa com aviso, e o resto do app sobe sem a chave. Em produção, o healthcheck não deve depender da IA.

Chave por cliente (o cliente traz a própria chave): guarde cifrada no banco, uma ativa por provedor, e monte `Credential` com `credentialId`. O classificador pausa **aquela** credencial (`markCredential`), não o app inteiro.

## Classificador

| Situação | Decisão |
|---|---|
| 401, 403 | `pause_credential` invalid |
| 402; 400 com "spend/usage limit"; 429 **sem** retry-after | `pause_credential` exhausted |
| 429 com retry-after; 408; 5xx; 529; conexão; timeout | `retry` com backoff (até `maxTries`) |
| 400 reconhecido por `skippable` (recurso desligado na conta) | `skip` com aviso |
| outro 400; 404; 413 | `fail` |

- Backoff: `min(base * 2^tries, max)` com jitter, e **nunca menos que o retry-after**.
- Cada adaptador traduz o erro do seu provedor para esse vocabulário. Exemplo da OpenAI: 429 `insufficient_quota` vira 402, e 429 de taxa sem cabeçalho vira `retryAfterMs: 0`, para não ser lido como cota.
- `fallbackReason`: `credential` (troca de provedor e marca a chave), `provider` (troca e põe em cooldown), `null` (recusa ou 400: outro provedor não resolve).

## Fallback com cooldown

Rota = lista ordenada `[{ provider, model }]`, configurável por tipo de chamada (ex.: rota "rápida" com Sonnet/Haiku primeiro). Provedor que caiu fica fora da rota por `cooldownMs` (padrão 5 min), **guardado no banco**: vários workers precisam ver o mesmo cooldown.

```prisma
model LlmProviderCooldown {
  scope     String              // workspaceId, ou "global"
  provider  String
  until     DateTime
  errorCode String
  @@id([scope, provider])
}
```

Saída estruturada entre provedores: o schema JSON precisa ser aceito por todos da rota (OpenAI `strict: true` exige `additionalProperties: false` e todos os campos em `required`). Valide a resposta com zod de qualquer forma; `INVALID_OUTPUT` não faz fallback.

Recusa (`stopReason: 'refusal'`) não troca de provedor em `route.ts`. Na Anthropic, os modelos atuais têm fallback de recusa do lado do servidor (parâmetro `fallbacks` em beta). Se o app gera conteúdo que pode esbarrar em classificador, ligue isso no adaptador, conferindo a doc atual.

## Custo por chamada

- `LlmResult.calls[]` tem uma entrada por requisição HTTP. Repetição e fallback que chegaram a cobrar também entram.
- `recordCall` grava uma linha por chamada, com o modelo **da chamada**, os 4 tipos de token e o USD calculado na hora com o preço vigente. Relatório soma linhas; não recalcula (pitfall 2).
- Preço por milhão de tokens vem de config (`prices(model)`), incluindo cache read/write. Preço muda e modelo novo aparece: código com tabela fixa fica errado em silêncio.

```prisma
model LlmUsage {
  id               String   @id @default(uuid())
  createdAt        DateTime @default(now())
  scope            String   // workspace/usuário que pagou
  requestName      String   // "resumo", "classificar"
  provider         String
  model            String
  inputTokens      Int
  outputTokens     Int
  cacheReadTokens  Int
  cacheWriteTokens Int
  costUsd          Decimal  @db.Decimal(12, 6)
  priceKnown       Boolean
  @@index([scope, createdAt])
}
```

## Fake e smoke

- `FakeLlmClient`: responde valor mínimo que valida no schema, estima tokens e simula cache (a chave inclui o schema, como na API). `respondWith(call, result)` e `failWith(call, error, times, provider)` roteirizam cenários.
- Dev com `LLM_FAKE=1`: o app inteiro roda sem rede. `LLM_FAKE_FAIL=anthropic` simula uma queda para ver o fallback na tela. `LLM_FAKE_DELAY_MS` deixa a UI de progresso visível.
- `from-env.ts` recusa `LLM_FAKE=1` com `NODE_ENV=production`: fake em produção entrega conteúdo falso sem erro.
- Smoke real: `describe.runIf(process.env.AI_SMOKE === '1')`, modelo por `AI_SMOKE_MODEL`, timeout longo. Gasta tokens; roda à mão ou em job manual.

## Adaptador sem SDK (Gemini, outros)

Mesmo molde de `openai.ts`:

1. `buildBody(request)`: system → campo de instrução do provedor; `stable` antes de `variable`; schema JSON no formato dele.
2. `postJson(url, headers, body, options, toXError)`: chave só no header.
3. Normalize `usage` (tire os tokens de cache da entrada, se o provedor os soma) e `stopReason`.
4. `toXError`: traduza o corpo de erro para `{ status, type, message, retryAfterMs }`. Mapeie "sem crédito" para 402.
5. Teste com `fetch` injetado e respostas gravadas (sucesso, 429 com e sem cabeçalho, 5xx, corpo ilegível).

## Provedor de texto simples (sem pipeline)

Para "gerar título/descrição" num app que não precisa de rota nem custo por etapa, uma interface mínima basta e mantém o Agent SDK separado:

```ts
export type TextRequest = { system: string; prompt: string; signal?: AbortSignal };
export type TextProvider = { label: string; generate(req: TextRequest): Promise<string> };
export class GenerationStopped extends Error {}
```

Cada IA vira uma implementação. O botão "Parar" aborta o `signal`, e a promessa rejeita com `GenerationStopped`, que a UI trata como cancelamento, não como erro.
