# Erros

Assets: `assets/packages/api-contract/src/errors/`, `assets/apps/backend/src/common/{errors,problem.filter,request-id.middleware}.ts`.

## Regra

**A API devolve código, nunca frase.** `ERROR_CODES` é a lista única, num pacote que backend e front importam. O front traduz cada código para o idioma da tela. Mensagem de erro do backend não chega à pessoa.

Por quê código e não frase: a frase muda (revisão de texto, outro idioma) e quebra quem compara string; o código é contrato. E frase gerada no backend tende a vazar detalhe interno.

## Catálogo

```
packages/api-contract/src/errors/
  codes.ts          ERROR_CODES as const, ErrorCode, isErrorCode
  http-status.ts    Record<ErrorCode, number>: código sem status reprova o typecheck
  http-status.spec.ts  todo código >= 400; nenhum 502/504
```

Export por subcaminho (`"./errors": "./dist/errors/index.js"` no `package.json`), consumido como `@repo/api-contract/errors`. Código novo: acrescente em `codes.ts`, o typecheck exige o status, o teste do front exige a tradução.

Nomes: `SUBSTANTIVO_ESTADO` em inglês maiúsculo (`CODE_EXPIRED`, `API_KEY_INVALID`). Formato de entrada inválido (`INVALID_EMAIL`) é diferente de conflito (`EMAIL_IN_USE`): o formulário precisa distinguir "malformado" de "já existe".

## Status: nunca 502/504

| Situação | Código | Status |
|---|---|---|
| Entrada inválida | `VALIDATION_FAILED`, `INVALID_*` | 400 |
| Sem sessão / token ruim | `UNAUTHENTICATED` | 401 |
| Sem permissão | `FORBIDDEN` | 403 |
| Não existe **ou é de outro tenant** | `NOT_FOUND` | 404 |
| Conflito de estado | `*_IN_USE`, `CONFLICT` | 409 |
| Provedor recusou o que mandamos | `PROVIDER_REJECTED` | 422 |
| Rate limit | `RATE_LIMITED` | 429 + `Retry-After` |
| Provedor ou dependência fora | `PROVIDER_UNAVAILABLE`, `SERVICE_UNAVAILABLE` | 503 + `Retry-After` |
| Inesperado | `UNKNOWN` | 500 |

Por quê nunca 502/504: atrás da Cloudflare (e de vários proxies) o 502/504 da origem é trocado pela página de erro do proxy. O corpo com `code` e `requestId` some e o cliente recebe HTML. O teste `http-status.spec.ts` trava isso.

`PROVIDER_ERROR` é interno: quem chama um provedor lança `new AppError('PROVIDER_ERROR', { providerStatus: res.status })` e o filtro decide. 4xx do provedor = recusou (422, repetir o mesmo corpo não adianta). 5xx, timeout, resposta malformada = indisponível (503, tente depois).

Falha do token de **terceiro** (OAuth de uma integração vencido) responde 409/422, **nunca 401**: o cliente trata 401 como "minha sessão caiu" e faz logout.

## GraphQL: `AppError` + `formatError`

```ts
throw new AppError('CODE_COOLDOWN', { retryInSeconds: 42 });
// -> { message: "CODE_COOLDOWN", extensions: { code: "CODE_COOLDOWN", retryInSeconds: 42 } }
```

```ts
GraphQLModule.forRoot<ApolloDriverConfig>({
  // ...
  formatError: (formatted) => formatGraphQLError(formatted),
  includeStacktraceInErrorResponses: false,
});
```

`formatGraphQLError` é a última barreira:

- código do catálogo passa, sem `stacktrace` nem `originalError`;
- erro de validação do Apollo (`GRAPHQL_VALIDATION_FAILED`, `BAD_USER_INPUT`, `GRAPHQL_PARSE_FAILED`) vira `VALIDATION_FAILED`;
- **todo o resto vira `UNKNOWN` sem mensagem**. Erro do Prisma traz caminho absoluto e SQL; erro de coerção do graphql-js cita o valor da variável (que pode ser uma chave de API).

Erro esperado não deve ir para o log como ERROR: um `@Catch(AppError)` que só devolve a exceção evita o log do Nest. Inesperado: logue a classe e alguns frames da stack, nunca a mensagem.

## REST: problem+json (RFC 9457)

`ProblemFilter` nos controllers REST:

```json
HTTP/1.1 503
Content-Type: application/problem+json
Retry-After: 10
X-Request-Id: 9f1c...

{ "type": "https://<dominio>/docs/erros#PROVIDER_UNAVAILABLE", "title": "PROVIDER_UNAVAILABLE",
  "status": 503, "code": "PROVIDER_UNAVAILABLE", "requestId": "9f1c..." }
```

- `HttpException` do Nest vira código pelo status (400 → `VALIDATION_FAILED`, 404 → `NOT_FOUND`, 413 do multer → `FILE_TOO_LARGE`). Nunca sai a frase do Nest ("Cannot GET /x").
- `extensions` do `AppError` viram membros extras, sem sobrescrever `type/title/status/code/requestId`.
- Rota desconhecida sob o prefixo da API: controller curinga que lança `NOT_FOUND`, para responder problem+json e não o HTML do Express.
- Resposta já começada (stream, redirect): o filtro só fecha.

## X-Request-Id

`RequestIdMiddleware`: reaproveita o id recebido só se casar com `^[A-Za-z0-9._-]{1,64}$`; senão gera um UUID. Nunca reflete entrada arbitrária (header injection, log forjado). Vai no header da resposta, no problem+json e em toda linha de log da requisição. O front mostra o `requestId` na tela de erro ("informe este código ao suporte").

## Front: tradução com teste de catálogo

```json
// apps/<app>/messages/pt-BR.json
{ "errors": { "CODE_COOLDOWN": "Aguarde {retryInSeconds}s para pedir outro código.", "UNKNOWN": "Algo deu errado. Tente de novo." } }
```

```ts
// apps/<app>/lib/errors.test.ts
import { ERROR_CODES } from '@repo/api-contract/errors';
import ptBR from '../messages/pt-BR.json';
import en from '../messages/en.json';

describe('catálogo de erros', () => {
  it.each([['pt-BR', ptBR], ['en', en]])('%s traduz todo código', (_l, catalog) => {
    const missing = ERROR_CODES.filter((c) => !(c in (catalog as { errors: Record<string, string> }).errors));
    expect(missing).toEqual([]);
  });
});
```

Código sem tradução cai na mensagem de `UNKNOWN` em runtime, mas o teste reprova antes. Com um idioma só, um `messages.ts` no próprio pacote (`messageFor(code)`) com o mesmo teste também serve. Erro de rede do cliente (`NETWORK_ERROR`) é do front: entra só no catálogo dele.
