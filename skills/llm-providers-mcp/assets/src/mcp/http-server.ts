import { All, Controller, HttpException, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Request, Response } from 'express';
import { z } from 'zod';

// Servidor MCP do próprio app, Streamable HTTP SEM estado: cada POST /mcp leva a mensagem
// JSON-RPC e recebe a resposta em JSON. Sem sessão e sem stream iniciado pelo servidor, então
// GET e DELETE respondem 405 (a spec do transporte permite).
//
// Ordem: token (401) → rate limit por token (429) → MCP. Dentro, cada ferramenta confere o
// escopo do token e o papel ATUAL do membro, chama o mesmo service do painel e grava auditoria.
//
// Peças do app que entram por DI (ver references/mcp-http.md):
//   McpTokens   autentica `Bearer <prefixo>_mcp_...` (só o SHA-256 no banco) e relê o papel
//   RateLimiter janela fixa por token (MCP_RATE_LIMIT, MCP_RATE_WINDOW_SECONDS)
//   MCP_TOOLS   lista de McpTool; services do app em McpServices

export const MCP_SCOPES = ['read', 'write', 'publish'] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export interface McpPrincipal {
  tokenId: string;
  userId: string;
  workspaceId: string;
  /** Papel do membro, relido do banco a cada requisição: trocar o papel vale na próxima chamada. */
  role: string;
  scopes: McpScope[];
}

export interface McpCallRecord {
  tool: string;
  args: unknown;
  ok: boolean;
  errorCode: string | null;
  durationMs: number;
}

export interface McpTokens {
  /** Lança HttpException 401 se ausente, malformado, desconhecido, revogado, expirado ou sem vínculo. */
  authenticate(authorization: string | undefined): Promise<McpPrincipal>;
  /** Nunca derruba a chamada que descreve. */
  recordCall(principal: McpPrincipal, call: McpCallRecord): Promise<void>;
}

export interface RateLimiter {
  hit(key: string): { allowed: boolean; limit: number; remaining: number; resetSeconds: number };
}

/** Services do app que as ferramentas chamam. Regra de negócio fica neles, não na ferramenta. */
export type McpServices = Record<string, unknown>;

export interface McpTool<S extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  scope: McpScope;
  /** Permissão do papel (a mesma matriz do painel). Leitura simples pode dispensar. */
  permission?: string;
  input: S;
  readOnly?: boolean;
  destructive?: boolean;
  run(ctx: { principal: McpPrincipal; services: McpServices }, args: z.infer<z.ZodObject<S>>): Promise<unknown>;
}

export const MCP_TOKENS = 'MCP_TOKENS';
export const MCP_RATE_LIMITER = 'MCP_RATE_LIMITER';
export const MCP_TOOLS = 'MCP_TOOLS';
export const MCP_SERVICES = 'MCP_SERVICES';
export const MCP_CAN = 'MCP_CAN';

/** `can(role, permission)` da matriz de permissões do app. */
export type Can = (role: string, permission: string) => boolean;

const INSTRUCTIONS = `<Uma frase sobre o app.> Fluxo: <list_x → get_x → create_x ...>.
Aprovações e publicação só depois que a pessoa leu e aprovou; nunca por iniciativa própria.
Erros voltam como JSON { error: { code, message } }: o code é estável, a message diz o motivo e o que fazer.`;

export class McpCallError extends Error {
  constructor(
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export interface McpRequestContext {
  principal: McpPrincipal;
  services: McpServices;
  tools: McpTool[];
  can: Can;
  audit: (principal: McpPrincipal, call: McpCallRecord) => Promise<void>;
}

/** Um servidor por requisição (transporte sem estado). Todas as ferramentas aparecem; o escopo é checado na chamada. */
export function buildMcpServer(ctx: McpRequestContext): McpServer {
  const server = new McpServer({ name: '<app>', version: '1.0.0' }, { instructions: INSTRUCTIONS });
  for (const tool of ctx.tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: `${tool.description} Requires the "${tool.scope}" scope.`,
        inputSchema: tool.input,
        annotations: { title: tool.title, readOnlyHint: !!tool.readOnly, destructiveHint: !!tool.destructive, openWorldHint: false },
      },
      ((args: Record<string, unknown>) => callTool(ctx, tool, args ?? {})) as never,
    );
  }
  return server;
}

export async function callTool(ctx: McpRequestContext, tool: McpTool, args: Record<string, unknown>): Promise<CallToolResult> {
  const started = Date.now();
  const record = (ok: boolean, errorCode: string | null) =>
    ctx.audit(ctx.principal, { tool: tool.name, args: summarizeArgs(args), ok, errorCode, durationMs: Date.now() - started });
  try {
    if (!ctx.principal.scopes.includes(tool.scope)) throw new McpCallError('FORBIDDEN', { missingScope: tool.scope });
    if (tool.permission && !ctx.can(ctx.principal.role, tool.permission)) throw new McpCallError('FORBIDDEN', { missingPermission: tool.permission });
    const result = await tool.run({ principal: ctx.principal, services: ctx.services }, args as never);
    await record(true, null);
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  } catch (err) {
    const error = toToolError(err);
    await record(false, error.code);
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error }, null, 2) }] };
  }
}

/** Código estável + frase fixa para o modelo (por quê e o que fazer). Erro desconhecido vira INTERNAL, sem vazar mensagem. */
export function toToolError(err: unknown): { code: string; message: string; [k: string]: unknown } {
  if (err instanceof McpCallError) return { code: err.code, message: hint(err.code, err.extra), ...err.extra };
  // Adapte: GraphQLError/HttpException do app com `extensions.code` estável também passam o código adiante.
  const code = (err as { extensions?: { code?: unknown } })?.extensions?.code;
  if (typeof code === 'string') return { code, message: hint(code, {}) };
  return { code: 'INTERNAL', message: hint('INTERNAL', {}) };
}

function hint(code: string, x: Record<string, unknown>): string {
  switch (code) {
    case 'FORBIDDEN':
      return x.missingScope
        ? `This token lacks the "${String(x.missingScope)}" scope. Ask the person to create a token with it in the panel.`
        : `The member who owns this token may not do that (role without "${String(x.missingPermission ?? '?')}").`;
    case 'NOT_FOUND':
      return 'Not found in this workspace. Check the id with the list tools.';
    case 'RATE_LIMITED':
      return `Too many requests with this token. Try again in ${String(x.retryAfterSeconds ?? 60)} seconds.`;
    case 'INTERNAL':
      return 'Unexpected error on the server. Try again later.';
    default:
      return `The request was refused (${code}).`;
  }
}

/** Para a auditoria: strings curtas, poucos itens, raso. Nenhuma ferramenta recebe segredo. */
export function summarizeArgs(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > 120 ? `${value.slice(0, 120)}… (${value.length} chars)` : value;
  if (Array.isArray(value)) return depth > 2 ? `[${value.length} items]` : value.slice(0, 20).map((v) => summarizeArgs(v, depth + 1));
  if (value && typeof value === 'object') {
    if (depth > 2) return '{…}';
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, summarizeArgs(v, depth + 1)]));
  }
  return value ?? null;
}

@Controller('mcp')
export class McpController {
  constructor(
    @Inject(MCP_TOKENS) private readonly tokens: McpTokens,
    @Inject(MCP_RATE_LIMITER) private readonly limiter: RateLimiter,
    @Inject(MCP_TOOLS) private readonly tools: McpTool[],
    @Inject(MCP_SERVICES) private readonly services: McpServices,
    @Inject(MCP_CAN) private readonly can: Can,
  ) {}

  @Post()
  async handle(@Req() req: Request, @Res() res: Response) {
    const principal = await this.open(req, res);
    const server = buildMcpServer({ principal, services: this.services, tools: this.tools, can: this.can, audit: (p, c) => this.tokens.recordCall(p, c) });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  @All()
  other(@Res() res: Response) {
    res.setHeader('Allow', 'POST');
    res.status(HttpStatus.METHOD_NOT_ALLOWED).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: this server is stateless, use POST.' }, id: null });
  }

  private async open(req: Request, res: Response): Promise<McpPrincipal> {
    let principal: McpPrincipal;
    try {
      principal = await this.tokens.authenticate(req.headers.authorization);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() === HttpStatus.UNAUTHORIZED) res.setHeader('WWW-Authenticate', 'Bearer realm="<app>-mcp"');
      throw err;
    }
    const rate = this.limiter.hit(principal.tokenId);
    res.setHeader('RateLimit-Limit', String(rate.limit));
    res.setHeader('RateLimit-Remaining', String(rate.remaining));
    res.setHeader('RateLimit-Reset', String(rate.resetSeconds));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.resetSeconds));
      throw new HttpException({ statusCode: 429, code: 'RATE_LIMITED' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    return principal;
  }
}
