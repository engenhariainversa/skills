# Servidor MCP do app (Streamable HTTP, sem estado)

Para clientes e usuários operarem o produto por um assistente (Claude Code, Claude Desktop, Cursor). Endpoint `POST https://api.<dominio>/mcp` no backend NestJS, ao lado do GraphQL.

## Por que sem estado

`StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })`, com um `McpServer` novo por requisição.

- Sem sessão em memória: escala com réplicas, sobrevive a deploy blue-green, não precisa de sticky session no proxy.
- Sem stream do servidor: `GET` e `DELETE` respondem `405` com `Allow: POST`. A spec do transporte permite.
- Por quê: servidor com sessão só compensa com notificação iniciada pelo servidor. Ferramentas de CRUD não têm isso.

## Ordem de checagem

```
POST /mcp
  1. token     Authorization: Bearer <prefixo>_mcp_...   → 401 + WWW-Authenticate: Bearer
  2. limite    por token (MCP_RATE_LIMIT/MCP_RATE_WINDOW_SECONDS, padrão 60/60 s)
               → 429 + Retry-After + RateLimit-Limit/Remaining/Reset
  3. MCP       JSON-RPC → ferramenta:
                 escopo do token (read | write | publish)  → isError FORBIDDEN
                 permissão do papel ATUAL do membro         → isError FORBIDDEN
                 limite próprio da ferramenta cara          → isError RATE_LIMITED
                 service do app (mesmo do painel)
                 auditoria (sempre, sucesso ou erro)
```

O papel é relido do banco em `authenticate`, a cada requisição. Rebaixar ou remover o membro vale na próxima chamada, sem revogar token. Membro removido do workspace → 401.

Ferramenta que dispara trabalho pago (gera conteúdo com LLM, envia e-mail em massa) ganha um limite próprio por token e janela (ex.: 10 por hora). Um agente em loop para aí.

## Tokens

```prisma
model McpToken {
  id          String    @id @default(uuid())
  workspaceId String
  userId      String    // o token age como este membro
  name        String    @default("")
  prefix      String    // "<prefixo>_mcp_ab12": para a pessoa reconhecer na lista
  lastFour    String
  keyHash     String    @unique // SHA-256 do token; o token em si nunca é gravado
  scopes      String[]
  expiresAt   DateTime?
  revokedAt   DateTime?
  lastUsedAt  DateTime?
  usageCount  Int       @default(0)
  createdAt   DateTime  @default(now())
  @@index([workspaceId])
}

model McpCall {
  id          String   @id @default(uuid())
  workspaceId String
  tokenId     String
  tool        String
  args        Json     @default("{}") // resumido: summarizeArgs
  ok          Boolean
  errorCode   String?
  durationMs  Int
  createdAt   DateTime @default(now())
  @@index([tokenId, createdAt])
}
```

```ts
import { createHash, randomBytes } from 'node:crypto';

const TOKEN_PREFIX = '<prefixo>_mcp_';
const TOKEN_RE = /^<prefixo>_mcp_[A-Za-z0-9_-]{32}$/;

/** 24 bytes aleatórios. Grava só hash, prefix e lastFour; mostra o token UMA vez. */
export function generateMcpToken() {
  const token = TOKEN_PREFIX + randomBytes(24).toString('base64url');
  return { token, hash: hashMcpToken(token), prefix: token.slice(0, TOKEN_PREFIX.length + 4), lastFour: token.slice(-4) };
}
/** SHA-256 basta: 192 bits aleatórios não são senha; busca por índice único. */
export const hashMcpToken = (t: string) => createHash('sha256').update(t).digest('hex');
export function mcpTokenFromHeader(h: string | undefined): string | null {
  const m = h?.match(/^Bearer\s+(\S+)\s*$/i);
  return m && TOKEN_RE.test(m[1]!) ? m[1]! : null;
}
```

- Prefixo próprio do MCP, diferente das chaves da API pública. Chave da API pública não abre o MCP, e vice-versa.
- No painel: nome, escopos, expiração (30/90/365 dias ou nunca), revogar na hora, limite de tokens ativos por membro, "ver chamadas" (últimas 50).
- `lastUsedAt` com resolução de minutos e fire-and-forget, para não pôr uma escrita no caminho de toda chamada.

## Ferramentas

`McpTool` em `assets/src/mcp/http-server.ts`:

- `name` snake_case e verbo primeiro: `list_items`, `get_item`, `create_item`, `publish_item`.
- `description` diz o que faz, quando usar e de onde vem cada id ("Id do item, de list_items"). O sufixo `Requires the "<escopo>" scope.` é automático.
- `input` é um shape zod com `.describe()` em cada campo, limites (`max`, `min`) e enums. Paginação com `page`/`perPage` e teto (50).
- `annotations`: `readOnlyHint` para leitura, `destructiveHint` para despublicar/apagar.
- A ferramenta **não tem regra própria**. Chama o service do painel, que valida, escopa por workspace e aplica os limites.
- `INSTRUCTIONS` do servidor: o fluxo típico em uma linha e as ações que só podem acontecer depois que a pessoa aprovou ("nunca aprove por iniciativa própria").

Erros voltam como resultado (`isError: true`), não como erro JSON-RPC:

```json
{ "error": { "code": "PUBLISH_LIMIT_REACHED", "message": "The site reached its weekly limit... Schedule it for ... (schedule_item).", "limit": 3, "availableAt": "..." } }
```

`code` é o mesmo da API GraphQL. `message` é uma frase fixa, em inglês, para o modelo: o motivo e a próxima ação. Recurso de outro workspace responde `NOT_FOUND`, nunca `FORBIDDEN`, para não confirmar que o id existe.

## Configurar clientes

```bash
# Claude Code
claude mcp add --transport http <app> https://api.<dominio>/mcp --header "Authorization: Bearer <prefixo>_mcp_..."
```

```json
// Cursor (.cursor/mcp.json) e clientes com HTTP + cabeçalhos
{ "mcpServers": { "<app>": { "url": "https://api.<dominio>/mcp", "headers": { "Authorization": "Bearer <prefixo>_mcp_..." } } } }

// Clientes que só rodam servidor local (stdio): ponte mcp-remote
{ "mcpServers": { "<app>": { "command": "npx", "args": ["-y", "mcp-remote", "https://api.<dominio>/mcp", "--header", "Authorization:Bearer <prefixo>_mcp_..."] } } }
```

## Testar

```bash
curl -s https://api.<dominio>/mcp \
  -H "Authorization: Bearer <prefixo>_mcp_..." \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_items","arguments":{}}}'
```

O `Accept` com os dois tipos é obrigatório. Sem ele o transporte responde 406.

Teste de unidade HTTP, sem banco: controller e transporte reais, `McpTokens` e services falsos.

```ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = new URL('/mcp', (await app.getUrl()).replace('[::1]', 'localhost'));
const client = new Client({ name: 'test', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: GOOD } } }));
expect((await client.listTools()).tools.map((t) => t.name)).toContain('list_items');
const res = await client.callTool({ name: 'list_items', arguments: {} });
```

Cubra:

- GET → 405;
- sem token → 401 com `WWW-Authenticate`;
- token limitado → 429 com `Retry-After`;
- escopo ausente → `isError` com `FORBIDDEN` e `missingScope`;
- papel sem permissão → `FORBIDDEN`;
- toda chamada gera `McpCall`, inclusive a que falhou;
- erro inesperado vira `INTERNAL`, sem stack no texto.

Body parser: o Nest já faz o parse do JSON, então passe `req.body` para `handleRequest`. Se o app desliga o body parser global, ligue para `/mcp`.
