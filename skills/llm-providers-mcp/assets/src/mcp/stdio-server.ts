#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z, ZodError } from 'zod';
import { maskDeep, maskText } from './mask-pii';
import { acquireLock, fileStorage, SessionLockedError, sessionDir } from './stdio-session';
// Do app: `createApi(storage): Api` (cliente com refresh single-flight) e a lista de ferramentas.
import { createApi } from './api';
import { ALL_TOOLS } from './tools';

// Servidor MCP stdio, só leitura, para a equipe usar no Claude Desktop/Code. Fala com a API
// do app como um cliente qualquer, com a sessão de uma identidade de equipe do tipo MCP.
//
//   <app>-mcp login    e-mail + código de 6 dígitos → session.json (0600)
//   <app>-mcp logout   revoga na API (melhor esforço) e apaga o arquivo
//   <app>-mcp          serve via stdio
//
// stdout é do protocolo MCP: TODO log e prompt vai para stderr.

const log = (message: string) => process.stderr.write(`${message}\n`);

/** Cliente da API do app (GraphQL/REST gerado). Renova o access com o refresh e grava no storage. */
export interface Api {
  me(): Promise<{ kind: string; effectivePermissions: { resource: string; action: string }[] }>;
  requestLoginCode(email: string): Promise<void>;
  verifyLoginCode(email: string, code: string): Promise<{ accessToken: string; refreshToken: string }>;
  logout(refreshToken: string): Promise<void>;
}

export interface ToolDef<I extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  input: I;
  /** Todas precisam estar nas permissões efetivas para a ferramenta EXISTIR. Vazio = qualquer identidade. */
  requires: readonly { resource: string; action: 'read' }[];
  run(args: z.infer<z.ZodObject<I>>, api: Api): Promise<unknown>;
}

/** Ferramenta sem permissão nem é registrada: o modelo não vê o que não pode usar. */
export function toolsFor(identity: { effectivePermissions: readonly { resource: string; action: string }[] }, all: readonly ToolDef[]): ToolDef[] {
  const held = new Set(identity.effectivePermissions.map((g) => `${g.resource}:${g.action}`));
  return all.filter((t) => t.requires.every((g) => held.has(`${g.resource}:${g.action}`)));
}

/** Saída única de toda ferramenta: valida a entrada, MASCARA o resultado, traduz o erro. */
export async function callTool(tool: ToolDef, args: unknown, api: Api): Promise<CallToolResult> {
  try {
    const parsed = z.object(tool.input).parse(args ?? {});
    const result = maskDeep(await tool.run(parsed, api));
    // structuredContent precisa ser objeto: lista vira { items }.
    const structured = Array.isArray(result) ? { items: result } : result;
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: structured as Record<string, unknown> };
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: toolErrorText(err) }] };
  }
}

/** Nunca ecoa dados do pedido, token nem mensagem crua. */
function toolErrorText(err: unknown): string {
  if (err instanceof ZodError) return `Argumentos inválidos: ${err.issues.map((i) => i.path.join('.') || 'argumentos').join(', ')}.`;
  const code = (err as { code?: string })?.code;
  if (code === 'UNAUTHENTICATED') return 'Sessão MCP inválida ou encerrada. Rode "<app>-mcp login" no terminal.';
  if (code === 'FORBIDDEN') return 'Sem permissão para esta leitura.';
  if (code === 'RATE_LIMITED') return 'Muitas requisições. Aguarde alguns instantes.';
  return maskText(`Falha na API (${code ?? 'INTERNAL'}).`);
}

export function buildServer(tools: ToolDef[], api: Api): McpServer {
  const server = new McpServer({ name: '<app>', version: '1.0.0' }, { capabilities: { tools: {} } });
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema: tool.input, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
      (args: Record<string, unknown>) => callTool(tool, args, api),
    );
  }
  return server;
}

async function serve(): Promise<void> {
  const dir = sessionDir();
  const storage = fileStorage(dir);
  if (!storage.getTokens()) {
    log('Nenhuma sessão MCP. Rode "<app>-mcp login" primeiro.');
    process.exitCode = 1;
    return;
  }
  let release: () => void;
  try {
    release = acquireLock(dir);
  } catch (e) {
    if (e instanceof SessionLockedError) {
      log(`${e.message} Encerre o outro servidor MCP antes.`);
      process.exitCode = 1;
      return;
    }
    throw e;
  }
  process.once('exit', release);
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => process.exit(0));
  const api = createApi(storage);
  const me = await api.me();
  if (me.kind !== 'MCP') {
    log('Esta sessão não é de um acesso MCP. Rode logout e login de novo.');
    process.exitCode = 1;
    return;
  }
  await buildServer(toolsFor(me, ALL_TOOLS), api).connect(new StdioServerTransport());
  log('<app>-mcp pronto (stdio)');
}

async function login(): Promise<void> {
  const storage = fileStorage(sessionDir());
  const api = createApi(storage);
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const ask = (q: string) => new Promise<string>((resolve) => rl.question(q, resolve));
  try {
    const email = (await ask('E-mail do membro da equipe: ')).trim();
    await api.requestLoginCode(email);
    log('Se este membro tem acesso MCP, o código foi enviado para o e-mail dele.');
    const code = (await ask('Código de 6 dígitos: ')).trim();
    storage.setTokens(await api.verifyLoginCode(email, code));
    if ((await api.me()).kind !== 'MCP') {
      storage.setTokens(null);
      throw new Error('Este acesso não é um acesso MCP. Peça a criação dele no painel.');
    }
    log('Sessão MCP criada.');
  } finally {
    rl.close();
  }
}

async function logout(): Promise<void> {
  const storage = fileStorage(sessionDir());
  const tokens = storage.getTokens();
  try {
    if (tokens) await createApi(storage).logout(tokens.refreshToken);
  } catch {
    // offline ou já revogada: o arquivo local sai de qualquer jeito
  } finally {
    storage.setTokens(null);
  }
  log('Sessão MCP encerrada.');
}

const command = process.argv[2];
const run = command === undefined ? serve : command === 'login' ? login : command === 'logout' ? logout : null;
if (!run) {
  log(`Comando desconhecido: ${command}. Use: <app>-mcp [login|logout]`);
  process.exitCode = 1;
} else {
  run().catch((err: unknown) => {
    log(`Erro: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
