# Servidor MCP stdio da equipe

Para a equipe interna (suporte, financeiro, operação) consultar dados pelo Claude Desktop/Code sem abrir o painel. Roda na máquina da pessoa, fala com a API do app como cliente comum, **só leitura**, com dados pessoais mascarados.

Por quê stdio e não o MCP HTTP do produto: o acesso da equipe vê dados de todos os clientes. Ele precisa de identidade própria com login forte, papel restrito e máscara. Num binário local, a sessão fica no disco da pessoa e a API continua sendo a única porta.

## Layout

```
apps/mcp/
├── package.json          "bin": { "<app>-mcp": "./dist/cli.js" }, build por tsup (ESM)
└── src/
    ├── cli.ts            = assets/src/mcp/stdio-server.ts (login | logout | serve)
    ├── api.ts            cliente da API (codegen GraphQL) com refresh single-flight
    ├── session/          = assets/src/mcp/stdio-session.ts (storage + lock)
    ├── mask-pii.ts       = assets/src/mcp/mask-pii.ts
    ├── tools/            uma pasta por domínio, ToolDef[] em tools/index.ts
    └── contract.test.ts  toda ferramenta x fixture cheia de dados pessoais
```

## Identidade MCP na API

- A identidade de equipe tem `kind: 'HUMAN' | 'MCP'`. Um admin cria o acesso MCP **de um membro**, na página de equipe. O acesso tem papel próprio, só com permissões `read`.
- Permissões efetivas = leituras do papel MCP **∩** o que o papel do dono pode ler. Rebaixar o dono reduz o MCP na próxima requisição.
- Login por código de 6 dígitos enviado ao e-mail do dono, com hash, TTL, limite de tentativas e consumo atômico. O acesso MCP não tem e-mail próprio. A resposta de "pedir código" é a mesma exista o acesso ou não.
- `me { kind effectivePermissions { resource action } }` é a fonte do registro de ferramentas.
- Teste e2e na API: criar o acesso, pedir e verificar o código, `me.kind === 'MCP'`, chamada fora da permissão → `FORBIDDEN`, revogar → sessão morre, login humano com o código MCP → recusado.

## Sessão local

- Pasta: `$APP_MCP_HOME` ou `~/.config/<app>-mcp`. A variável permite duas sessões (dois acessos) na mesma máquina.
- `session.json` com `0600`, pasta com `0700`, escrita atômica (`tmp` + `chmod` + `rename`). O `chmod` explícito existe porque `mkdir` não muda pasta que já existia e o `umask` pode afrouxar o `mode`.
- `logout` revoga na API (melhor esforço) e **sempre** apaga o arquivo.

## Lock de processo

O refresh token gira a cada uso, com detecção de reuso: o mesmo refresh apresentado duas vezes revoga a família inteira. Dois processos com a mesma sessão (duas janelas do Claude Desktop) se derrubam. Então um processo por sessão:

- O pid vai para um tmp privado, que é publicado com `link` (atômico, `EEXIST` se ocupado). O lock nunca aparece vazio.
- Lock com pid morto é movido com `rename` e conferido de novo. Se outro processo o pegou nesse meio-tempo, o lock é devolvido. Dois processos na corrida não apagam o lock um do outro.
- `process.kill(pid, 0)` com `EPERM` = vivo (processo de outro usuário).
- Teste de corrida: mock de `renameSync` que troca o pid no meio, e depois confira que o lock vivo foi restaurado e não sobrou arquivo.

## Registro por permissão

`toolsFor(me, ALL_TOOLS)` filtra **antes** de registrar. Ferramenta sem permissão não existe para o modelo. Ele não tenta, não recebe `FORBIDDEN` e não pede para a pessoa "liberar". O registro acontece no início do processo. Se o papel muda, a API recusa a próxima chamada (`FORBIDDEN`), e reiniciar o servidor atualiza a lista.

## Saída única

`callTool` é a única saída de toda ferramenta:

1. valida a entrada com `z.object(tool.input)`;
2. `maskDeep(resultado)`;
3. `structuredContent` (lista vira `{ items }`, porque precisa ser objeto) + texto JSON;
4. erro → texto em pt-BR sem dado do pedido, token ou mensagem crua. Sessão inválida → "rode `<app>-mcp login`".

Dinheiro sai em centavos **e** formatado (`{ cents, currency, formatted }`). Listas têm `pageSize` com teto.

## Mascarador

`mask-pii.ts`, duas camadas:

1. **Por campo** (`FIELD_MASKS`): `cpf`, `cnpj`, `document`, `phone`, `email`, `birthDate`. Mascara qualquer formato guardado, inclusive só dígitos. Acrescente os campos do seu domínio (chave Pix, documento do pagador...).
2. **Texto livre**: regex em toda string, com separadores opcionais (gente digita de muitos jeitos).

Preserva UUID e data ISO, que não são dados pessoais e o modelo precisa deles para encadear chamadas. Onze dígitos soltos: CPF se o dígito verificador fecha, senão celular, senão CPF (na dúvida, mascara). Dez dígitos sem `+55` são id ou timestamp. Nascimento mantém só o ano, lido do texto e não por `Date` (o fuso mudaria o ano).

## Teste de contrato

Com `Client` + `InMemoryTransport` do SDK, sem rede:

```ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const [clientT, serverT] = InMemoryTransport.createLinkedPair();
await buildServer(ALL_TOOLS, fixtureApi()).connect(serverT);
const client = new Client({ name: 'contract', version: '0' });
await client.connect(clientT);
for (const t of (await client.listTools()).tools) {
  const res = await client.callTool({ name: t.name, arguments: sampleArgs(t) });
  const text = JSON.stringify(res);
  for (const leak of LEAKS) expect(text).not.toMatch(leak); // CPF, CNPJ, e-mail, telefone formatados
}
```

A fixture da API devolve objetos fundos em que **toda folha string** alterna entre sementes de dado pessoal (formatadas e só dígitos), e os campos pessoais vêm no formato em que a API guarda. Campo novo sem máscara aparece aqui, não em produção. A fixture também registra quais operações da API foram chamadas: só operações de leitura são aceitas.

## Configuração do cliente

```json
{
  "mcpServers": {
    "<app>": { "command": "node", "args": ["<caminho>/apps/mcp/dist/cli.js"], "env": { "APP_API_URL": "https://api.<dominio>/graphql" } }
  }
}
```

Primeiro `APP_API_URL=... node apps/mcp/dist/cli.js login` no terminal. O prompt vai para stderr, porque stdout é do protocolo.
