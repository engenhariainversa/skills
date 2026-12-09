---
name: llm-providers-mcp
description: Integra um app TypeScript (NestJS/Next.js em monorepo) com provedores de LLM e expõe o app para agentes por MCP. Camada de provedor com request neutro pensado para cache de prompt, escolha por env, classificador único de erro (repetir, pausar, pular, falhar), backoff que respeita retry-after, fallback com cooldown, custo gravado por chamada e fake (LLM_FAKE=1) para dev e testes; servidor MCP do app via Streamable HTTP sem estado (token com escopos, rate limit, auditoria); servidor MCP stdio para a equipe (sessão 0600, lock, mascarador de dados pessoais); Claude Agent SDK com ferramentas MCP in-process. Use sempre que o usuário falar em "LLM", "IA", "Claude", "Anthropic", "OpenAI", "Gemini", "provedor de IA", "trocar de modelo", "cache de prompt", "custo de tokens", "fallback de modelo", "429/overloaded", "saída estruturada", "MCP", "servidor MCP", "ferramentas para agente", "Agent SDK", "agente dentro do app" ou "mascarar dados pessoais para IA".
---

# Provedores de LLM e servidores MCP do app

Destilado de apps em produção que chamam vários provedores de LLM num pipeline pago, expõem o produto para assistentes por MCP e rodam um agente com Claude Agent SDK. Cada regra nasceu de um erro que custou dinheiro, um dia de depuração ou um vazamento evitado por pouco.

Quatro peças, independentes. Use só as que o app precisa:

| Peça | Quando | Código | Detalhes |
|---|---|---|---|
| Camada de provedor | o app chama um LLM | `assets/src/llm/` | `references/providers.md` |
| MCP HTTP do app | clientes/usuários operam o produto pelo Claude, Cursor etc. | `assets/src/mcp/http-server.ts` | `references/mcp-http.md` |
| MCP stdio da equipe | a equipe consulta dados internos pelo Claude Desktop/Code | `assets/src/mcp/stdio-*.ts`, `mask-pii.ts` | `references/mcp-stdio.md` |
| Agent SDK in-process | um agente dentro do app usa ferramentas do app | `assets/src/agent/sdk-session.ts` | `references/agent-sdk.md` |

Armadilhas em `references/pitfalls.md`. Leia antes de mexer em prompt, schema ou custo.

## Regras que valem para tudo

- **Uma costura só.** O app fala com `LlmClient.complete(LlmRequest, Credential)`. Etapas, resolvers e jobs nunca importam SDK de provedor nem olham status HTTP.
- **Um classificador só.** Todo erro de provedor passa por `classifyLlmError` (`assets/src/llm/classify-error.ts`). Retry em outro lugar (SDK com `maxRetries` > 0, `p-retry` no job) multiplica a espera e esconde cota esgotada.
- **Sem preço no código.** Modelo padrão é id em `DEFAULT_MODELS` (Anthropic: `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`), trocável por env. Preço vem de config; modelo sem preço grava tokens com custo 0 e aviso `PRICE_UNKNOWN`.
- **Fake no dev, real só com flag.** `LLM_FAKE=1` em dev e CI (recusado com `NODE_ENV=production`). Teste com o modelo real só com `AI_SMOKE=1`, fora do CI padrão.
- **Ferramenta de agente não tem regra própria.** Ferramenta MCP chama o mesmo service do painel. Validação, escopo de workspace e limites ficam no service.
- **Erro para o modelo é código estável + frase fixa** que diz o motivo e o que fazer. Nunca stack, nunca mensagem crua, nunca dado do pedido.

## Passo a passo: camada de provedor

1. Copie `assets/src/llm/` para o pacote que roda as chamadas. O backend é o normal; num monorepo com pipeline, use `packages/<engine>/src/llm/` com os adaptadores no backend. Dependência: `@anthropic-ai/sdk`, só para `anthropic.ts`.
2. `.env.example`:
   ```env
   LLM_PROVIDER=anthropic          # anthropic | openai | gemini
   ANTHROPIC_API_KEY=
   # LLM_MODEL=claude-opus-5-5     # padrão em DEFAULT_MODELS
   # LLM_MODEL_FAST=claude-sonnet-5-5
   LLM_FAKE=1                      # dev: sem rede e sem custo. Nunca em produção.
   # LLM_FAKE_FAIL=anthropic       # dev: o fake responde 529 nesse provedor (testa o fallback)
   ```
3. Monte a chamada pelo layout de cache. Instruções e contexto fixo vão em `system`/`stable`, sempre na mesma ordem e nos mesmos bytes. O que muda (tarefa, dados, data de hoje) vai em `variable`. Chamadas que dividem prefixo usam o **mesmo** schema de saída.
4. Chame por `completeWithRoute(route, request, deps)` (`route.ts`). Ele repete, faz fallback, põe o provedor em cooldown e grava o custo de cada chamada por `recordCall`. A tabela de uso tem uma linha por chamada: provedor, modelo, os 4 tipos de token, `costUsd`, nome da chamada.
5. Esconda a função quando `llmEnabled()` for falso. Sem chave, a IA some da tela e o resto do app funciona. Com a chave errada, `llmFromEnv()` lança `LlmNotConfiguredError` com o nome da variável; responda 503 com código estável.
6. Testes: `FakeLlmClient` com `respondWith`/`failWith`. Garanta 429 sem retry-after → credencial pausada, 529 → fallback + cooldown, refusal → falha sem fallback e custo gravado nas tentativas.

## Passo a passo: MCP HTTP do app

1. `pnpm --filter backend add @modelcontextprotocol/sdk` (zod já no projeto). Copie `assets/src/mcp/http-server.ts` para `apps/backend/src/mcp/`.
2. Crie a tabela de tokens MCP (hash SHA-256, prefixo, 4 últimos, escopos, expiração, revogação) e a de chamadas (auditoria). Modelo em `references/mcp-http.md`.
3. Implemente `McpTokens.authenticate`, que relê o papel do membro a cada requisição, e um `RateLimiter` por token. Registre os providers `MCP_*` no `McpModule`.
4. Escreva as ferramentas como `McpTool`: nome snake_case, descrição que diz quando usar e de onde vem cada id, `scope`, `permission`, `input` zod. Escreva também as `INSTRUCTIONS` do servidor: o fluxo e o que exige aprovação humana.
5. Teste com `curl` (`references/mcp-http.md`) e com `claude mcp add --transport http`.

## Passo a passo: MCP stdio da equipe

1. `apps/mcp/` com `bin`, build por `tsup`. Copie `stdio-server.ts`, `stdio-session.ts` e `mask-pii.ts`.
2. Na API: identidade de equipe do tipo MCP com papel próprio, login por código de e-mail, `me { kind effectivePermissions }`.
3. Cada `ToolDef` declara `requires`. `toolsFor` registra só o que a identidade pode ler.
4. Teste de contrato: `Client` + `InMemoryTransport` do SDK chamando toda ferramenta com fixtures cheias de dados pessoais. Nenhum pode sair sem máscara.

## Passo a passo: Agent SDK

1. `@anthropic-ai/claude-agent-sdk` no pacote do agente. Copie `assets/src/agent/sdk-session.ts`.
2. Um `TOOL_SPECS` como fonte única de schema e descrição. Handler, hook e testes leem de `toolShape(name)`.
3. Isolamento: `tools: []`, `allowedTools` só com `mcp__<server>__<tool>`, `permissionMode: 'dontAsk'`, `settingSources: []`, `strictMcpConfig: true`, cwd vazio e estável por conversa.
4. Hook `PreToolUse` nega campo desconhecido com a lista dos aceitos. Teste o hook direto; o smoke com o Claude real (`AI_SMOKE=1`) confirma o caminho inteiro.

## Checklist

- [ ] Nenhum `import` de SDK de provedor fora de `llm/<provedor>.ts`
- [ ] SDK com `maxRetries: 0`; retry só em `route.ts`
- [ ] 429 sem retry-after pausa a credencial e avisa o dono; não repete
- [ ] Uma linha de uso por chamada, com o modelo da chamada
- [ ] `cacheReadTokens` > 0 na segunda chamada com o mesmo prefixo (confira no relatório de custo)
- [ ] `LLM_FAKE=1` recusado em produção; smoke real só com `AI_SMOKE=1`
- [ ] MCP HTTP: GET/DELETE → 405, sem token → 401 com `WWW-Authenticate`, acima do limite → 429 com `Retry-After`
- [ ] Toda ferramenta grava auditoria, inclusive quando falha
- [ ] MCP stdio: logs só em stderr, sessão 0600 em pasta 0700, segundo processo recusa iniciar
- [ ] Toda saída do MCP stdio passa por `maskDeep`
- [ ] Agent SDK: hook de campo desconhecido com teste próprio
