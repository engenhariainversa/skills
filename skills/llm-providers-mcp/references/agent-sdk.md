# Claude Agent SDK com ferramentas MCP in-process

Para um agente **dentro do app**: chat que edita o documento, assistente que opera a timeline, revisor que aplica correções. O modelo decide quais ferramentas chamar e em que ordem.

Quando NÃO usar: chamada única (resumo, classificação, extração). Isso é `LlmClient.complete` com saída estruturada (`references/providers.md`). Loop de ferramentas hospedado no servidor e controlado pelo app: use a Messages API com tool use. O Agent SDK é o harness do Claude Code como biblioteca: roda o executável do Claude Code como processo filho. Por isso serve melhor em app desktop (Electron) ou worker com o Claude Code instalado.

Pacote: `@anthropic-ai/claude-agent-sdk`. Código em `assets/src/agent/sdk-session.ts`.

## Peças

| Peça | API | Para quê |
|---|---|---|
| Ferramentas | `tool(name, description, zodShape, handler, { annotations })` | cada ferramenta do app |
| Servidor in-process | `createSdkMcpServer({ name, version, tools })` em `options.mcpServers` | sem processo nem porta extra |
| Nome visto pelo modelo | `mcp__<server>__<tool>` | `allowedTools` e o hook usam esse nome |
| Isolamento | `tools: []`, `allowedTools`, `permissionMode: 'dontAsk'`, `settingSources: []`, `strictMcpConfig: true` | só as nossas ferramentas, nada do Claude Code da máquina |
| Sessão | `persistSession: true` + `resume: sessionId` + `cwd` estável | continuar a conversa quando o projeto reabre |
| Hook | `hooks.PreToolUse` com `permissionDecision: 'deny'` | recusar campo desconhecido (abaixo) |
| Resultado | mensagem `type: 'result'`: `subtype`, `is_error`, `result`, `errors`, `total_cost_usd` | fim do turno e custo |

`env` do processo filho é o ambiente **completo**, porque o SDK não mescla com `process.env`. Passe `{ ...process.env, ... }` e tire o que não deve vazar. `pathToClaudeCodeExecutable` aponta o Claude Code instalado. Em app desktop, é o do usuário, que entra com a conta dele.

## Isolamento

```ts
tools: [],                                   // nenhuma embutida: Bash, Read, Write, Edit, WebFetch...
allowedTools: TOOL_NAMES.map(mcpToolName),   // só as nossas, pré-aprovadas
permissionMode: 'dontAsk',                   // o que não está na lista é negado sem perguntar
settingSources: [],                          // sem settings, CLAUDE.md, hooks nem MCPs do usuário
strictMcpConfig: true,
cwd: '<pasta vazia, estável por conversa>',  // nada para ler; o resume procura a sessão por cwd
```

Sem isso, o agente do app herda o `CLAUDE.md`, os MCPs e as permissões de quem está logado na máquina.

## Campo desconhecido some em silêncio

O validador do servidor MCP do SDK **remove** campos que não estão no schema antes de chamar o handler, sem erro. O modelo chama `update_item({ id, title, color })`, o handler recebe `{ id, title }`, responde ok, e a cor nunca muda. Ninguém fica sabendo.

Validar no handler não adianta: ele já recebe a entrada limpa. A correção é um hook `PreToolUse`, que vê a entrada crua:

```ts
PreToolUse: [{ hooks: [async (input) => {
  if (input.hook_event_name !== 'PreToolUse') return { continue: true };
  const name = TOOL_NAMES.find((n) => mcpToolName(n) === input.tool_name);
  const refused = name ? unknownFieldsMessage(name, input.tool_input) : null;
  if (!refused) return { continue: true };
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: refused } };
}] }]
```

A mensagem diz o que foi recusado e quais campos existem, e o modelo corrige na hora. O hook vê só o primeiro nível dos argumentos.

**Fonte única:** `tool()`, `unknownFieldsMessage` e os testes leem `toolShape(name)`. Campo acrescentado por função (ex.: `contextId` em toda ferramenta que aceita agir em outro documento) entra em `toolShape`. Quem ler `TOOL_SPECS[name].shape` direto recusa o campo novo (pitfall 4).

## Conversa longa

Para chat com "parar" sem perder contexto: uma `query()` por conversa, com `prompt` sendo um `AsyncIterable<SDKUserMessage>` (uma fila). Cada envio empurra uma mensagem. "Parar" chama `q.interrupt()` e aborta um `AbortSignal` que os handlers de lote consultam, porque o interrupt não cancela a ferramenta em andamento. Se o processo cair, a próxima `query()` usa `resume` com o último `session_id` visto no `system/init`.

```ts
class Inbox implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private waiting: ((r: IteratorResult<SDKUserMessage>) => void) | null = null;
  private done = false;
  push(content: string) {
    const msg: SDKUserMessage = { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null };
    if (this.waiting) { this.waiting({ value: msg, done: false }); this.waiting = null; } else this.items.push(msg);
  }
  close() { this.done = true; this.waiting?.({ value: undefined, done: true }); this.waiting = null; }
  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return { next: () => {
      const item = this.items.shift();
      if (item) return Promise.resolve({ value: item, done: false });
      if (this.done) return Promise.resolve({ value: undefined, done: true });
      return new Promise((resolve) => (this.waiting = resolve));
    } };
  }
}
```

Texto em tempo real: `includePartialMessages: true` e `stream_event` com `content_block_delta`/`text_delta` (só com `parent_tool_use_id === null`).

Texto de um turno só (gerar título), sem ferramentas: a mesma `query()` com `allowedTools: []`, `maxTurns: 1` e `persistSession: false`, atrás da interface `TextProvider` (`references/providers.md`). Não divide nada com o chat.

## Testes

- `query` injetável (`opts.query ?? sdkQuery`). Nos testes, uma sessão fake roteirizada emite `system/init`, chama os handlers e termina com `result`.
- Teste do hook sem o SDK: chame `agentOptions(opts).hooks.PreToolUse[0].hooks[0]` com `{ hook_event_name: 'PreToolUse', tool_name: mcpToolName('update_item'), tool_input: { id: 'a', color: 'red' } }` e confira o `deny`.
- Teste que todo campo de `toolShape(name)` passa no hook (pega a divergência entre fonte e validador).
- Smoke com o Claude real, só com `AI_SMOKE=1`: tarefa curta, confira `turn_end ok` e que uma ferramenta de escrita rodou. Modelo por `AI_SMOKE_MODEL` (padrão `claude-opus-5-5`; um modelo menor barateia).

## Saída estruturada com o SDK da Anthropic

Fora do Agent SDK, `zodOutputFormat` (`@anthropic-ai/sdk/helpers/zod`) monta o `output_config.format` a partir de um schema zod. Ele exige **zod v4**: no arquivo que monta o schema, `import * as z from 'zod/v4'`, mesmo que o resto do projeto esteja na API v3 (os dois convivem no `zod@3.25+`). Ver pitfall 3.
