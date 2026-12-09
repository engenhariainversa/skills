import { createSdkMcpServer, query as sdkQuery, tool, type Options } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

// Agente com Claude Agent SDK e ferramentas do app num servidor MCP in-process.
// Só as nossas ferramentas existem para o modelo: embutidas do Claude Code desligadas, nada de
// settings/CLAUDE.md/hooks/MCPs do usuário, cwd numa pasta vazia.

export const MCP_SERVER = 'app';
export const mcpToolName = (name: string) => `mcp__${MCP_SERVER}__${name}`;

/**
 * FONTE ÚNICA do que cada ferramenta aceita. O `tool()` do SDK, o hook de campos desconhecidos
 * e os testes leem daqui. Se um campo extra (ex.: id de contexto) é acrescentado por função,
 * TODOS leem pela mesma função (`toolShape`), nunca o `shape` cru (pitfall 4).
 */
export const TOOL_SPECS = {
  get_item: {
    description: 'Lê um item pelo id.',
    readOnly: true,
    shape: { id: z.string().min(1).describe('id do item (de list_items)') },
  },
  update_item: {
    description: 'Altera o título e/ou a nota de um item. Um passo de desfazer.',
    readOnly: false,
    shape: {
      id: z.string().min(1),
      title: z.string().min(1).max(200).optional(),
      note: z.string().max(2000).optional(),
    },
  },
} as const satisfies Record<string, { description: string; readOnly: boolean; shape: z.ZodRawShape }>;

export type ToolName = keyof typeof TOOL_SPECS;
export const TOOL_NAMES = Object.keys(TOOL_SPECS) as ToolName[];

export function toolShape(name: ToolName): z.ZodRawShape {
  return TOOL_SPECS[name].shape;
}

/**
 * O validador do SDK REMOVE campos desconhecidos em silêncio antes do handler: o modelo manda
 * `color`, o handler nunca vê, responde ok, e nada acontece. O hook compara a entrada crua.
 * (Só o primeiro nível dos argumentos.)
 */
export function unknownFieldsMessage(name: ToolName, input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const known = Object.keys(toolShape(name));
  const unknown = Object.keys(input).filter((k) => !known.includes(k));
  if (!unknown.length) return null;
  return `${name} não tem o campo ${unknown.map((k) => `"${k}"`).join(', ')}: nada foi feito. Campos aceitos: ${known.join(', ') || 'nenhum'}.`;
}

export type ToolHandler = (args: Record<string, unknown>) => Promise<{ text: string; isError?: boolean }>;

export interface AgentOptions {
  handlers: Record<ToolName, ToolHandler>;
  model: string; // ex.: 'claude-opus-5-5'
  systemPrompt: string;
  /** Pasta vazia e ESTÁVEL por conversa: o `resume` procura a sessão gravada por cwd. */
  cwd: string;
  /** Ambiente COMPLETO do processo filho (o SDK não mescla com process.env). */
  env: Record<string, string | undefined>;
  resume?: string;
  pathToClaudeCodeExecutable?: string;
}

export function agentOptions(opts: AgentOptions): Options {
  const tools = TOOL_NAMES.map((name) =>
    tool(
      name,
      TOOL_SPECS[name].description,
      toolShape(name),
      async (args) => {
        const out = await opts.handlers[name](args as Record<string, unknown>);
        return { content: [{ type: 'text' as const, text: out.text }], ...(out.isError ? { isError: true } : {}) };
      },
      { annotations: { readOnlyHint: TOOL_SPECS[name].readOnly } },
    ),
  );
  return {
    model: opts.model,
    systemPrompt: opts.systemPrompt,
    mcpServers: { [MCP_SERVER]: createSdkMcpServer({ name: MCP_SERVER, version: '1.0.0', alwaysLoad: true, tools }) },
    hooks: {
      PreToolUse: [
        {
          hooks: [
            async (input) => {
              if (input.hook_event_name !== 'PreToolUse') return { continue: true };
              const name = TOOL_NAMES.find((n) => mcpToolName(n) === input.tool_name);
              const refused = name ? unknownFieldsMessage(name, input.tool_input) : null;
              if (!refused) return { continue: true };
              return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: refused } };
            },
          ],
        },
      ],
    },
    tools: [], // nenhuma embutida (Bash, Read, Write, WebFetch...)
    allowedTools: TOOL_NAMES.map(mcpToolName), // as nossas, pré-aprovadas
    permissionMode: 'dontAsk', // o resto é negado sem perguntar
    settingSources: [], // isolado do Claude Code da máquina
    strictMcpConfig: true,
    persistSession: true,
    ...(opts.resume ? { resume: opts.resume } : {}),
    cwd: opts.cwd,
    env: opts.env,
    ...(opts.pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable: opts.pathToClaudeCodeExecutable } : {}),
  };
}

/** Um turno: manda o prompt, devolve a resposta, o custo e o id da sessão (guarde para o `resume`). */
export async function runTurn(prompt: string, opts: AgentOptions, run: typeof sdkQuery = sdkQuery) {
  let sessionId = opts.resume;
  for await (const m of run({ prompt, options: agentOptions(opts) })) {
    if (m.type === 'system' && m.subtype === 'init') sessionId = m.session_id;
    if (m.type === 'result') {
      const ok = m.subtype === 'success' && !m.is_error;
      const error = m.subtype === 'success' ? (m.is_error ? m.result : undefined) : m.errors.join('; ') || m.subtype;
      return { ok, text: m.subtype === 'success' ? m.result : '', error, costUsd: m.total_cost_usd, sessionId };
    }
  }
  return { ok: false, text: '', error: 'o agente encerrou sem resultado', costUsd: 0, sessionId };
}
