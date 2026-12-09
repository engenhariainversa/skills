# Armadilhas do Next.js em Docker (e em monorepo)

Cada item: o sintoma como aparece, a causa e o que fazer. Procure aqui pelo trecho da mensagem antes de depurar.

## Build da imagem

**`next/font/google` quebra o build no runner.**
Sintoma: `Can't resolve '@vercel/turbopack-next/internal/font/google/font'`, `next/font/google queries have exactly one entry`, ou `An error occurred in 'next/font'. TypeError: Cannot read properties of null (reading '1')` depois de `Retrying 1/3...`, num commit que buildou minutos antes.
Causa: o `next/font/google` baixa CSS e fontes do Google durante o `next build`; rede instável no runner (ou uma resposta malformada) vira erro que parece de código.
Correção: fontes no repo (woff2) com `next/font/local`. Rerun resolve uma vez, não o problema. Escolha e geração das fontes da marca: skill `web-design-system`.

**`next build` com `NODE_ENV=development` falha no `/404`.**
Sintoma: `Error: <Html> should not be imported outside of pages/_document` ao pré-renderizar `/404`, depois do aviso `You are using a non-standard "NODE_ENV" value`.
Causa: o build herdou `NODE_ENV=development` (stage `dev`, serviço de dev do compose, shell do agente).
Correção: `ENV NODE_ENV=production` no stage de build (já no template). No container de dev:
`docker compose --profile dev exec -e NODE_ENV=production dev pnpm build`.

**`NEXT_PUBLIC_*` com valor errado ou vazio em produção.**
Causa: são embutidas no bundle durante o `next build`; `environment` do container não muda nada no navegador.
Correção: `ARG` sem default no stage de build + `RUN test -n "$VAR" || exit 1`; o compose passa por `build.args`. Mudar a URL exige rebuild.

**`COPY --from=build /app/public ./public`: `not found` no runner.**
Causa: `public/` vazia não existe no checkout (o git não guarda pasta vazia).
Correção: um arquivo versionado em `public/` (`robots.txt`).

**Imagens, CSS ou JS 404 com `output: "standalone"`.**
Causa: o standalone não leva `public/` nem `.next/static`.
Correção: copiar os dois no runtime (template). Em monorepo, os caminhos ficam sob `apps/<app>/` e o server em `apps/<app>/server.js` (`outputFileTracingRoot` na raiz).

**`Only async functions are allowed to be exported in a "use server" file.`**
Causa: arquivo com `"use server"` vira módulo de Server Actions; todo export precisa ser função async (cada um vira endpoint). Constante, tipo em runtime ou estado inicial exportado dali derruba o build; `tsc` e testes passam.
Correção: constantes e estado inicial do formulário num arquivo à parte (`lib/<form>-state.ts`); o arquivo de actions exporta só as actions.

**`Functions cannot be passed directly to Client Components unless you explicitly expose it by marking it with "use server".`**
Causa: Server Component passando função (render prop, `children` como função) para um Client Component; props entre os dois precisam ser serializáveis.
Correção: o componente que usa o render prop vira client (`'use client'`), ou a função fica do lado client.

**Página que lê do backend sai estática com o fallback congelado.**
Sintoma: `next build` marca a rota como `○ (Static)`; em produção ela mostra o conteúdo padrão e o backend nunca recebe a query.
Causa: nada na rota a tira do pré-render (`draftMode()` sozinho não tira); o build renderizou sem backend e congelou o fallback.
Correção: `export const dynamic = 'force-dynamic'` (com cache de dados por tag para não bater no backend a cada request), ou `revalidate`. Confira o símbolo da rota na saída do build.

## Runtime

**Healthcheck sem `curl`.**
A imagem `node:alpine` não garante `curl`/`wget`. Use o Node:
`["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"]`.
`127.0.0.1`, não `localhost` (o server standalone escuta em IPv4 com `HOSTNAME=0.0.0.0`; `localhost` pode virar `::1`). Sem healthcheck, `docker compose up --wait` e o deploy só esperam "running".

**Redirect de route handler manda para `https://0.0.0.0:3000/...`.**
Causa: atrás do proxy, o server standalone (`HOSTNAME=0.0.0.0`) monta `req.url` com o próprio bind, e
`new URL('/painel', req.url)` (ou `NextResponse.redirect` com essa URL) vira um `Location` absoluto para o container.
Correção: `Location` relativo, que o navegador resolve contra a URL pública. O `NextResponse.redirect` exige URL
absoluta, então use `Response` direto:
`return new Response(null, { status: 303, headers: { Location: '/painel' } })`. Se precisar de URL absoluta (e-mail,
OAuth `redirect_uri`), monte com a origem pública da config (`APP_URL`), nunca com `req.url`.

**Lighthouse/buscador diz que falta `<meta name="description">`, e ela está na página.**
Causa: o Next 15 transmite a metadata (streaming) e só a põe no `<head>` para os bots da lista `htmlLimitedBots`;
os outros a recebem no `<body>`. Correção: `htmlLimitedBots: /./` no `next.config.ts` de site público (landing,
blog). Detalhes de SEO: skill `nextjs-seo-i18n`.

**`instrumentation.ts` arrasta código Node para o bundle Edge.**
Sintoma: build passa com `A Node.js module is loaded ('node:child_process' …) which is not supported in the Edge Runtime`, trace `[Edge Instrumentation]: … → instrumentation.ts`.
Causa: o Next compila a `instrumentation.ts` também para Edge e só elimina o código depois de `if (process.env.NEXT_RUNTIME !== 'nodejs') return` **na mesma função**. Um `await import(...)` numa função auxiliar chamada pelo `register()` não é eliminado.
Correção: toda função da `instrumentation.ts` que faz import dinâmico de código de servidor começa com o guard:

```ts
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { startJobs } = await import('@/server/jobs');
  startJobs();
}

function startQueue() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return; // repetido de propósito
  // ... await import('@/server/queue') ...
}
```

Trabalho que falha no boot (ex.: migration em app único): `process.exit(1)` e deixe o `restart` do Docker tentar de novo; app no ar sem banco migrado só devolve 500.

**O `.env` da raiz do monorepo não chega ao Next em `apps/<app>`.**
Sintoma: variáveis do `.env` da raiz faltam no app, sem erro, mesmo com `loadEnvConfig(raiz)` no `next.config.ts`.
Causa: o Next carrega o env de `apps/<app>` antes de importar o config, e o `@next/env` devolve esse cache numa segunda chamada sem `forceReload`.
Correção: em dev, rode pelo compose (ele injeta as variáveis) ou, se o `.env` precisa mesmo ficar na raiz,
`loadEnvConfig(root, process.env.NODE_ENV === 'development', console, true)` no topo do `next.config.ts`, sem `.env*` dentro de `apps/<app>` (o `forceReload` os descartaria). Em produção as variáveis vêm do compose, não de arquivo. O mesmo vale para o Prisma em `packages/database`: rode pelo container ou exporte as variáveis.

**Arquivos gravados pelo app somem no deploy.**
Causa: gravaram na camada do container. Correção: `DATA_DIR` apontando para um volume nomeado, com a pasta criada e com dono do usuário não-root na imagem.

## Dev

**Hot reload não percebe mudanças.** `WATCHPACK_POLLING=true` no stage `dev` (template).

**`node_modules` do host sobrescreve o da imagem.** `node_modules` e `.next` em volumes nomeados (template).

**`pnpm install` num container com o projeto montado cria `.pnpm-store/` no repo.** `-e npm_config_store_dir=/tmp/pnpm-store` (ou `rm -rf .pnpm-store`) e `.pnpm-store` no `.gitignore`.
