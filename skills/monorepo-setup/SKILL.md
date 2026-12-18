---
name: monorepo-setup
description: Monta ou estende um monorepo TypeScript com pnpm workspaces + Turborepo (apps/ + packages/) - Next.js para landing e painéis, NestJS GraphQL code-first com Subscriptions, Apollo em @repo/graphql, Prisma em @repo/database, brand/ui/shell, api-contract, configs compartilhadas; um Dockerfile multi-target, compose de dev com hot reload e entrypoint, compose de produção com healthcheck e overlay por ambiente, migrations checadas no CI, testes de backend com banco de teste e convenções para agentes (lições, decisões, trabalho em paralelo). Use sempre que o usuário falar em "monorepo", "workspaces", "turborepo", "landing + cms + api no mesmo repo", "adicionar um app/package", "apps/mobile no monorepo", "backend GraphQL", "subscription/WebSocket", "Dockerfile do monorepo", "migrations do Prisma", "conflito de migration", "testes do backend", "vários agentes em paralelo", "CI de PR", "CLAUDE.md do projeto", "docs/lessons" ou quando dois apps precisam dividir tipos, banco ou componentes.
---

# Monorepo pnpm + Turborepo, tudo em Docker

Destilado de monorepos reais em produção (landing + CMS + painel em Next.js, backend NestJS GraphQL, Prisma, app Expo). Cada regra aqui nasceu de um erro que custou um deploy ou um dia de integração; o porquê de cada uma está em `references/`.

## Layout

```
/
├── apps/
│   ├── landing/        Next.js (site público)             porta 4052
│   ├── cms/            Next.js (painel)                   porta 4051
│   ├── backend/        NestJS + GraphQL code-first + Subscriptions (graphql-ws)   porta 4050
│   └── mobile/         Expo/React Native (opcional)       fora das imagens de servidor; build local (skill mobile-release)
├── packages/
│   ├── database/       Prisma: schema em pasta (um .prisma por domínio), migrations, scripts de migration (@repo/database, dist/)
│   ├── graphql/        client Apollo (HTTP + WebSocket) + queries por domínio (@repo/graphql, fonte)
│   ├── api-contract/   contrato zod da API REST, se houver (@repo/api-contract, dist/: backend e mobile consomem)
│   ├── brand/          tokens da marca, fonte única para web e mobile       (skill web-design-system)
│   ├── ui/             shadcn/ui tematizado com a marca (@repo/ui, fonte)    (skill web-design-system)
│   ├── shell/          shell das SPAs: sidebar, topbar, PageBar (ou ui/shell) (skill spa-app-shell)
│   ├── tsconfig/       base.json, nextjs.json, nestjs.json
│   └── eslint-config/  flat config do ESLint 9 (@repo/eslint-config/next)
├── package.json        scripts = "turbo run <task>", só turbo + prettier
├── pnpm-workspace.yaml apps/* e packages/*
├── turbo.json          ^build em build/typecheck/test/codegen, env estrito com passThroughEnv
├── .prettierrc.json    estilo real do código (sem ele o prettier reformata tudo)
├── Dockerfile          um arquivo, um target por app (backend, cms, landing[, mobile-web])
├── Dockerfile.dev      imagem única de dev: deps + source + prisma generate
├── docker-compose.yml          produção: ${VAR:?}, healthcheck em todos os serviços
├── docker-compose.<amb>.yml    overlay por ambiente: name fixo, container_name, rede proxy, ports: !reset []
├── docker-compose.dev.yml      dev com hot reload, credenciais fixas de dev, porta do Postgres por worktree
├── .env.example        toda variável, com defaults de dev seguros de commitar
├── CLAUDE.md           regras do repo e processo do agente
├── docs/lessons/       uma lição por arquivo (Sintoma/Causa/Correção/Como evitar/Evidência)
├── docs/decisions/     decisões por card, um arquivo cada, sem numeração global
└── .github/workflows/
    ├── pr-check.yml    PR → migrations, manifests no Dockerfile, imagens de produção + boot + migrations
    └── deploy.yml      push na main → produção (skill github-selfhosted-deploy)
```

Templates em `assets/` (root, root/docs, packages, backend, next, docker, github). Copie e troque os placeholders `<...>`.

## Convenções que seguram o monorepo

- **Nomes**: packages são `@repo/<nome>`, apps têm nome simples (`backend`, `cms`, `landing`). Dependência interna sempre `"@repo/x": "workspace:*"`.
- **Comandos por pacote**: `pnpm --filter <nome> <script>`, da raiz. Nunca `cd apps/x && pnpm ...` em scripts, Docker ou CI.
- **tsconfig compartilhado**: cada app estende `@repo/tsconfig/nextjs.json` ou `nestjs.json`; cada package estende `base.json`.
- **Package como fonte ou via `dist/`**: só Next consome → fonte + `transpilePackages`; backend, mobile ou script Node consomem → `dist/` com `build`. Pacote `dist/` exige build antes de testar quem consome e typecheck de **todos** os consumidores ao mudá-lo. Detalhes em `references/build-and-test.md`.
- **pnpm estrito**: cada pacote declara o que importa em runtime. Dependência só em `@types/x` passa no typecheck e derruba a imagem de produção.
- **Turbo**: `^build` antes de `build`, `typecheck`, `test` e `codegen`; `NEXT_PUBLIC_*` em `env` do `build`; variáveis de teste em `passThroughEnv` (o modo estrito esconde `DATABASE_URL`).
- **Migrations, nunca `db push`**: geradas só pelo Prisma (`db:migrate:dev` com banco, `db:migrate:new` sem banco), nunca com nome ou horário digitado; aditivas (expand/contract); o CI barra ordem, nome e timestamp repetido (`references/migrations.md`).
- **Schema Prisma em pasta** (Prisma ≥ 6.7): `prisma/schema.prisma` só com `generator` e `datasource`, models em `prisma/models/<dominio>.prisma`, `"prisma": { "schema": "./prisma" }`.
- **Nada de arquivo central que toda feature edita**: módulo Nest por domínio, exports por subcaminho, decisões e lições um arquivo cada.
- **Portas fixas por app** (4050/4051/4052) em `package.json`, compose e `PORT`. Postgres de dev numa porta por worktree (`POSTGRES_DEV_PORT`).
- **`.env.example` com toda variável**, comentada, com defaults de dev reais. Produção nunca lê esse arquivo.
- **Prettier e ESLint com config real** no repo (`.prettierrc.json`, `@repo/eslint-config/next`) e `eslint` declarado nos apps.

## Backend GraphQL: nasce com Subscriptions

O backend do template (`assets/backend/`) já sobe com os três tipos de operação: query e mutation por HTTP e **subscription por WebSocket**, protocolo `graphql-ws`, no mesmo path `/graphql`. Ligar isso no dia 1 custa quatro arquivos; ligar depois custa reabrir auth, proxy e client. As peças:

| Peça | Arquivo | O que faz |
|---|---|---|
| Servidor WS | `src/app.module.ts` | `subscriptions: { 'graphql-ws': { path, onConnect } }`; `onConnect` copia `connectionParams.authorization` para o header da request do upgrade; `context` normaliza `req` para HTTP e WS |
| Auth única | `src/auth/gql-auth.guard.ts` | `GqlAuthGuard` (passport-jwt) lê `ctx.req` nos três tipos de operação; `@CurrentUser()` dá o usuário ao resolver |
| Barramento | `src/pubsub/pubsub.module.ts` | `PUB_SUB` global (`graphql-subscriptions`); em memória para uma instância, `RedisPubSub` quando houver réplicas |
| Exemplo | `src/events/events.resolver.ts` | mutation `notify` publica; `@Subscription notificationAdded` assina com `filter` por usuário e guard |
| Client | `packages/graphql/src/client/create-client.ts` | `createApolloClient({ uri, wsUri, getToken })`: `split` manda subscription para `GraphQLWsLink` e o resto para `HttpLink`; token em header e em `connectionParams` |

Uma subscription nova é: publicar no `PUB_SUB` onde o estado muda (service, job, webhook), um método `@Subscription(() => Tipo, { filter })` que devolve `pubSub.asyncIterableIterator('topico')`, e no client `useSubscription`/`client.subscribe` com o documento. Passo a passo, auth, proxy e teste de terminal em `references/graphql-subscriptions.md`.

Armadilhas do Nest que o typecheck não pega (default de parâmetro no construtor, `@Global` em spec de submódulo, `@Args` nullable sem `type`, seed que roda em produção, admin criado por seed): `references/nest-pitfalls.md`. Vitest com SWC, banco de teste `<db>_test` e dublês: `references/build-and-test.md`.

**Seeds**: `prisma/seed.ts` (`db:seed`) roda em todo deploy e só cria o que a produção precisa (papéis, configurações); `prisma/seed.dev.ts` (`db:seed:dev`) tem a demo e recusa produção. **Nenhum cria admin**: num banco novo, o primeiro admin nasce do primeiro acesso (`/setup` no admin, skill `nestjs-api-baseline`), em dev e em produção. Templates em `assets/packages/database/prisma/`.

O template vem sem banco de propósito (o `notify` de exemplo só publica). Com dados de verdade, adicione `@repo/database` ao backend e publique no PubSub logo depois de gravar. O nginx do proxy já repassa `Upgrade`/`Connection` e o Cloudflare Tunnel aceita WebSocket, então `wss://api.<dominio>/graphql` funciona sem rota nem porta extra. O app mobile usa o mesmo `createApolloClient` (skill `react-native-mobile-app` → `references/graphql-client.md`).

## Docker

Detalhe e porquês em `references/docker.md`. O essencial:

- **Um Dockerfile multi-target**: `base` → `deps` → `source` → `packages-build` → `<app>-build` → runtime `<app>`. O compose escolhe com `build.target`.
- **`deps` copia o `package.json` de todo app em `apps/*`**, inclusive o mobile (fora do install com `--filter "!mobile"`). Faltando um, o `--frozen-lockfile` falha; o `pr-check.yml` acusa.
- **`NEXT_PUBLIC_*` como `ARG` sem default**, com `test -n` que falha o build se vierem vazias. `GIT_SHA`/`BUILD_TIME` viram a versão exibida no app.
- **`next build` com `NODE_ENV=production`** explícito (herdar `development` quebra o `/404`) e **fontes locais** (`next/font/google` quebra o build no runner; skill `web-design-system`).
- **Next em `output: standalone`** com `outputFileTracingRoot` na raiz; o runtime copia `public/` e `.next/static` à mão. Toda pasta copiada tem um arquivo versionado.
- **Runtimes como `USER node`**; pnpm via `npm install -g`.
- **Target `mobile-web` opcional** para o subdomínio m. (receita em `references/docker.md`, roteamento na skill `spa-app-shell`).

### Dev com hot reload

`Dockerfile.dev` é uma imagem só: instala tudo, copia o código e roda `pnpm --filter @repo/database build`. O `docker-compose.dev.yml` sobe `db`, `backend`, `cms`, `landing` a partir dela, cada um com seu `command: pnpm --filter <app> dev`, montando **apenas as pastas de código** como volumes (montar a raiz sobrescreveria `node_modules` e `dist` da imagem). O backend de dev entra por `docker/dev-entrypoint.sh` (`assets/docker/dev-entrypoint.sh`): install → build dos packages → `prisma generate` → `migrate deploy` → seed (`db:seed`, o de produção) → seed de dev (`db:seed:dev`, demo) → dev. Qualquer comando passado ao `run` substitui só o último passo, com o banco já migrado. Postgres em UTC, na porta `${POSTGRES_DEV_PORT:-5433}`.

```bash
docker compose -f docker-compose.dev.yml up --build            # tudo
docker compose -f docker-compose.dev.yml up db backend         # só API
docker compose -f docker-compose.dev.yml run --rm backend pnpm --filter backend test   # testes no lugar do dev
docker compose -f docker-compose.dev.yml exec backend pnpm --filter @repo/database db:migrate:dev --name add_x
```

### Produção

- `docker-compose.yml` sem sufixo é produção: `${VAR:?}` em toda obrigatória, Postgres sem porta e em UTC, portas em `127.0.0.1:`, uploads em volume nomeado com `UPLOADS_DIR` no mesmo caminho do mount.
- **Healthcheck em todos os serviços** com `node -e "fetch(...)"` (ou `net.connect`): sem ele, `up --wait` só espera "running". O backend expõe `/health`.
- **Overlay por ambiente** (`assets/docker/docker-compose.prod.yml`): `name` fixo, `container_name`, rede externa `proxy`, `ports: !reset []`. Vhost e túnel: skill `docker-nginx-cloudflare-proxy`.

## Migrations

Em produção, `migrate deploy` é **um passo do deploy num container avulso**, antes de recriar os serviços (`docker compose run --rm --no-deps backend pnpm --filter @repo/database db:migrate:deploy`); se falhar, a versão antiga segue no ar. O backend não migra no boot. No CI o `pr-check.yml` roda o mesmo comando num banco vazio, sobe tudo com `--wait` e confere o drift com `db:migrate:check`. `packages/database/scripts/check-migrations.mjs` barra migration da `main` editada/removida, nome fora do padrão, timestamp repetido, redondo ou anterior à última da `main`. Tudo em `references/migrations.md`.

## Deploy

Pipeline (gerar `.env` no servidor fora do checkout, build, backup, migrations, `up --wait`, health, rollback): skill `github-selfhosted-deploy`. O que o monorepo entrega para ela: o comando de migration acima, healthcheck em todos os serviços, o overlay do ambiente e os build args `GIT_SHA`/`BUILD_TIME`/`NEXT_PUBLIC_*`.

## CI de PR e trabalho em paralelo

`assets/github/pr-check.yml` roda em todo PR: checa migrations, confere que todo app está no stage `deps`, monta **todas as imagens de produção**, migra um banco vazio, sobe tudo com `up --wait` e confere o drift. Typecheck não pega provider Nest sem registro nem dependência só em `@types`; o boot da imagem de produção pega. Exija o job agregador `ci` na proteção da `main` (sem filtro `paths`). Com runner self-hosted (o padrão quando há servidor), use o `assets/ci.yml` da skill `github-selfhosted-deploy` e traga para ele o job `dockerfile-manifests` daqui; o `pr-check.yml` é a versão para runner hospedado do GitHub.

Antes de dividir o trabalho em épicos e soltar mais de um agente no repo, leia `references/parallel-work.md`. Resumo:

- história sai da `main` e volta para a `main` em PR pequeno; épico é agrupamento no quadro, não branch;
- uma história por vez por padrão; 2–3 em paralelo só em áreas diferentes; história que toca schema ou dependências vai para a fila;
- **cada worktree com o próprio Postgres, numa porta própria**, em UTC (senão o teste de um agente roda no banco do outro);
- merge com CI verde, um por vez (automação, ou o agente se o dono autorizou).

## Adicionar um app ou package

Checklist em `references/add-app-or-package.md`. Resumo: `package.json` com `workspace:*`, `tsconfig.json` estendendo o compartilhado, linha no stage `deps` do Dockerfile e do `Dockerfile.dev`, stages `<app>-build` e `<app>`, serviço com healthcheck no compose de produção, overlay de cada ambiente, compose de dev, `.env.example`, vhost se for público. App mobile tem seção própria (fora das imagens, `--filter "!mobile"`, React fixado por `pnpm.overrides`).

## CLAUDE.md, lições e decisões

Copie `assets/root/CLAUDE.md`, `assets/root/docs/lessons/README.md` e `assets/root/docs/decisions/README.md`. O CLAUDE.md traz:

- **processo do agente**: segue sozinho spec → plano → produção; para só em decisão de produto nova ou bloqueio real; deploy quebrado é investigar, corrigir e registrar a lição; usar o que a máquina já tem antes de pedir à pessoa;
- `docker info` antes de qualquer `docker`; compose de dev para desenvolver (o sem sufixo é produção); `pnpm --filter`; Prisma pelo container (o package não lê o `.env` da raiz);
- `.env.example` para toda variável; Prettier/ESLint pela config do repo;
- migrations, packages `dist/`, banco por worktree, testes intermitentes;
- lições em `docs/lessons/` (procurar antes de depurar, registrar ao resolver) e decisões em `docs/decisions/`, um arquivo por item.

Armadilhas de Next.js em Docker (env da raiz não chega ao app, `instrumentation.ts`, `"use server"`): skill `nextjs-docker-bootstrap`.
