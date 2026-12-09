# Pitfalls (Sintoma → Causa → Regra)

## NestJS

**Parâmetro com default no construtor chega `undefined`**
- Sintoma: `new RateLimiter()` no teste funciona; no app, `this.max` é `undefined` e tudo passa (ou `Nest can't resolve dependencies of X (?)` no boot).
- Causa: o DI injeta pelo `design:paramtypes`. O default do parâmetro nunca é usado: o Nest tenta resolver `Number`/`Object` como provider.
- Regra: classe configurável não é `@Injectable` com default; registre por `useFactory` (`{ provide: TOKEN, useFactory: () => new RateLimiter(5, 60_000) }`). O smoke do `AppModule` pega no CI.

**Spec de submódulo não enxerga provider de módulo `@Global()`**
- Sintoma: o app sobe, mas `Test.createTestingModule({ imports: [ItemsModule] })` falha com `can't resolve PubSub`.
- Causa: módulo `@Global` só fica global quando importado pela raiz. No spec, a raiz é o próprio submódulo.
- Regra: quem injeta importa o módulo explicitamente. `@Global` só para infraestrutura que todo módulo usa (Prisma, PubSub), e o spec importa esse módulo também.

**`@Args` nullable sem `type` derruba o schema no boot**
- Sintoma: `UndefinedTypeError: Undefined type error. Make sure you are providing an explicit type for the "x"` ou campo `Object` no schema.
- Causa: `x?: string | null` emite `Object` no `design:paramtypes` (união com `null` não tem tipo em runtime).
- Regra: `type` explícito em todo arg e campo nullable: `@Args('x', { type: () => String, nullable: true }) x?: string | null`. O `schema.spec.ts` pega antes do deploy.

**WebSocket do GraphQL aceita frames de 100 MiB antes de qualquer auth**
- Sintoma: um cliente qualquer manda um frame enorme no `/graphql` e o processo sobe de memória; o limite de corpo HTTP (1 MB) não vale ali.
- Causa: o `@nestjs/graphql` cria os servidores `ws` sem opções; fica o `maxPayload` padrão do `ws` (100 MiB).
- Regra: `SocketLimits` ajusta `maxPayload` (64 KiB) em `onApplicationBootstrap` e **recusa subir** se não achar a instância (upgrade do pacote mudou o caminho interno). Um e2e manda um frame grande e espera o close 1009.

**Token de tempo real abre a API inteira**
- Sintoma: o ticket do WebSocket (que mora no JS da página) funciona como Bearer em qualquer query.
- Causa: todo JWT divide o segredo, e o guard só confere a assinatura.
- Regra: `kind` em todo JWT; cada guard aceita só o seu. Ticket de 60 s, emitido por mutation autenticada com throttle.

## Sessão e redirect

**Logout surpresa com duas abas abertas**
- Sintoma: a pessoa é deslogada "do nada", sempre com mais de uma aba ou logo depois de navegar rápido.
- Causa: duas requisições rotacionaram o mesmo refresh token; a segunda é reuso para a API, que derruba a família.
- Regra: single-flight por refresh token no servidor web (e no app mobile), guardando o resultado por alguns segundos. Rotação só em route handler e server action.

**Redirect manda para `https://0.0.0.0:<porta>`**
- Sintoma: depois do login ou do refresh, o navegador vai para `0.0.0.0`.
- Causa: route handler do Next standalone (`HOSTNAME=0.0.0.0`) atrás do proxy monta `new URL(path, req.url)` com o próprio bind.
- Regra: `Location` relativo (`redirectToPath`) em route handler. Link de e-mail e callback de OAuth usam a URL pública do env (`APP_URL`), nunca o host da requisição.

**`?next=` vira open redirect**
- Sintoma: `/entrar?next=//evil.com` (ou `/.//evil.com`, `/\evil.com`) leva para fora depois do login.
- Causa: checar só `startsWith('/')`; a normalização de dot-segments transforma `/.//x` em `//x`.
- Regra: `safeNext` normaliza e confere de novo; teste com os três casos.

## E-mail e tokens

**Link de verificação "já usado" na primeira vez que a pessoa clica**
- Sintoma: a pessoa abre o link e vê "link inválido".
- Causa: a página consumia o token no carregamento; o preview do cliente de e-mail, o scanner de links corporativo ou o StrictMode (efeito duplo em dev) chegaram antes.
- Regra: a página mostra um botão; a confirmação é um POST/mutation no clique.

**Reset de senha enumera contas**
- Sintoma: "e-mail não encontrado" no esqueci-minha-senha.
- Causa: resposta diferente para conta existente e inexistente.
- Regra: sempre `true`; o e-mail só sai se a conta existe e está ativa. Mesmo tempo de resposta não é garantido, então o envio roda sem bloquear quando possível.

## Erros e proxy

**Cliente recebe página HTML da Cloudflare em vez do erro da API**
- Sintoma: o app mostra "erro desconhecido"; o log da API tem o `requestId`, o cliente não.
- Causa: a API respondeu 502/504 (provedor fora) e o proxy trocou pela página dele.
- Regra: provedor que recusou = 422; fora do ar = 503 + `Retry-After`. Teste do catálogo proíbe 502/504. O mesmo vale para route handler do Next.

**401 de integração desloga a pessoa**
- Sintoma: token OAuth de uma integração venceu e o painel faz logout.
- Causa: a API respondeu 401; o cliente trata 401 como "minha sessão caiu".
- Regra: 401 só para a sessão da própria API. Falha de credencial de terceiro é 409/422 com código próprio.

## Upload

**Path traversal passa pelo `startsWith(root)`**
- Sintoma: chave `../uploads-old/x` lê fora da pasta de uploads.
- Causa: `/data/uploads-old/x`.startsWith(`/data/uploads`) é `true`.
- Regra: `startsWith(root + sep)`; e nome do usuário nunca entra no caminho.

**413 em HTML do nginx em vez de `FILE_TOO_LARGE`**
- Sintoma: arquivo grande retorna página HTML e o cliente não sabe o limite.
- Causa: `client_max_body_size` do nginx menor que o limite do multer.
- Regra: os dois iguais (`MAX_UPLOAD_BYTES`); teto por tipo no service.

## Testes

**Teste de matriz de permissões falha num papel que deveria passar**
- Sintoma: o manager recebe "nada a mudar" (ou `CONFLICT`) em vez de passar, só quando o owner rodou antes.
- Causa: a chamada do owner mudou o estado; a do manager virou no-op.
- Regra: percorra do papel mais fraco para o mais forte, ou resete o estado entre papéis.

**e2e apagou o banco de dev**
- Sintoma: depois de rodar os testes, o banco de dev está vazio.
- Causa: `DATABASE_URL_TEST` ausente e o setup caiu na `DATABASE_URL`.
- Regra: `assertTestDatabaseUrl` no `setupFiles`, antes de qualquer import.
