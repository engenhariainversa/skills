# Checklist: adicionar um app ou package

## Package novo (`packages/<nome>`)

1. `package.json`: `"name": "@repo/<nome>"`, `"private": true`, `"version": "0.0.0"`.
   - Só apps Next consomem (ui, brand, shell, clients web): fonte, `"exports": { ".": "./src/index.ts" }` (ou por subcaminho), sem build. Entra em `transpilePackages` dos apps.
   - Backend NestJS, mobile ou script Node consomem (`database`, `api-contract`, regras de domínio): `dist/`, `"main": "./dist/index.js"`, `"types": "./dist/index.d.ts"`, `"build": "tsc"`. Ganha uma linha no stage `packages-build` do Dockerfile.
2. `tsconfig.json`: `{ "extends": "@repo/tsconfig/base.json", "compilerOptions": { "outDir": "dist" }, "include": ["src"] }` e `"@repo/tsconfig": "workspace:*"` em devDependencies.
3. Quem usa: `"@repo/<nome>": "workspace:*"` nas `dependencies`.
4. `pnpm install` dentro do container de dev (atualiza `pnpm-lock.yaml`). O stage `deps` do Dockerfile já copia `packages/` inteiro.
5. Hot reload: `./packages/<nome>/src:/app/packages/<nome>/src` nos volumes dos apps que o usam em `docker-compose.dev.yml`.
6. Package `dist/`: `pnpm --filter @repo/<nome> build` antes de testar quem consome, e `pnpm turbo run typecheck --filter=...@repo/<nome>` ao mudá-lo (`build-and-test.md`).

Design system (`packages/brand`, `packages/ui`): skill `web-design-system`. Shell das SPAs (sidebar, topbar, PageBar): skill `spa-app-shell`.

## Domínio novo no backend

Cada domínio vive em arquivos próprios, para que histórias de domínios diferentes não se encontrem no mesmo arquivo (`parallel-work.md`):

1. `packages/database/prisma/models/<dominio>.prisma` com os models; `db:migrate:dev --name <dominio>_init` no container de dev (sem banco: `db:migrate:new`).
2. `apps/backend/src/<dominio>/<dominio>.module.ts` registrando resolvers/services do domínio; o `AppModule` ganha **só** a linha de import do módulo. Provider usado e não listado em `providers` só aparece no boot, por isso o `pr-check.yml` sobe a imagem de produção.
3. Queries/tipos do client em `packages/graphql/src/<dominio>/index.ts` + entrada `"./<dominio>"` em `exports`; quem consome importa `@repo/graphql/<dominio>`.
4. Decisão que valha registrar: `docs/decisions/<CARD>-<slug>.md`.

## App novo (`apps/<app>`)

1. Escolha a próxima porta da faixa (ex.: 4053) e fixe em `package.json` (`dev`/`start` com `--port`), `PORT` e nos composes.
2. `package.json` com nome simples (`<app>`), scripts `dev`/`build`/`start`/`lint`/`typecheck`/`test`, deps `@repo/*` com `workspace:*`. Toda dependência importada em runtime declarada aqui (não só `@types/x`).
3. `tsconfig.json` estendendo `@repo/tsconfig/nextjs.json` (ou `nestjs.json`). App Next: `next.config.ts` de `assets/next/next.config.ts` (standalone + `outputFileTracingRoot` + `transpilePackages`), `eslint.config.mjs` com `export { default } from '@repo/eslint-config/next';` e `eslint` em devDependencies.
4. `public/` com ao menos um arquivo versionado (`robots.txt`): o `COPY` do runtime falha com pasta vazia.
5. **Dockerfile**:
   - stage `deps`: `COPY apps/<app>/package.json ./apps/<app>/package.json` (o `pr-check` falha sem ela).
   - Next: `<app>-build` a partir de `next-build-base` e runtime `<app>` standalone, como `cms`. `NEXT_PUBLIC_*` novas entram como `ARG` sem default, com `test -n` se obrigatórias.
   - Node/Nest: `<app>-build` a partir de `packages-build` e runtime copiando `dist`, `node_modules`, `packages/`, com `USER node`.
6. **Dockerfile.dev**: a mesma linha `COPY apps/<app>/package.json`.
7. **docker-compose.yml** (prod): serviço com `build.target`, `build.args` das `NEXT_PUBLIC_*` e `GIT_SHA`/`BUILD_TIME`, `environment` com `${VAR:?}` nas obrigatórias, porta em `127.0.0.1:`, **healthcheck** (`node -e fetch(...)`), `depends_on` com `condition: service_healthy` se consome a API, `restart: unless-stopped`.
8. **Overlay** de cada ambiente (`docker-compose.<ambiente>.yml`): `container_name`, `networks: [default, proxy]`, `ports: !reset []`.
9. **docker-compose.dev.yml**: serviço com `dockerfile: Dockerfile.dev`, `command: pnpm --filter <app> dev`, volumes só das pastas de código, porta.
10. **`.env.example`**: toda variável nova, com comentário.
11. Público: vhost no proxy (skill `docker-nginx-cloudflare-proxy`) e a origem em `CORS_ORIGINS` do backend.
12. `pnpm install` no container de dev e `docker compose -f docker-compose.dev.yml up --build <app>` para validar.

## Verificação rápida

```bash
pnpm --filter <app> build                                  # dentro do container de dev, com NODE_ENV=production
docker compose --env-file .env.ci build <app>              # target de produção compila (NEXT_PUBLIC_* preenchidas)
docker compose --env-file .env.ci config | grep -A12 "^  <app>:"   # portas, args e healthcheck
```

## App mobile (`apps/mobile`, Expo / React Native)

O app nativo vive no monorepo para dividir contrato, tipos e queries com o backend, mas **não roda em Docker nem entra em imagem de servidor**: o dev é Metro + development build e o build de loja é local (skill `mobile-release`). Scaffold e arquitetura: skill `react-native-mobile-app`. Aqui fica só o que muda no monorepo.

1. Copie o template da skill para `apps/mobile/` (`"name": "mobile"`) e, se a API for REST, `packages/api-contract/` (`@repo/api-contract`, zod compilado para `dist/`, usado pelo backend para validar e pelo app para decodificar). Se for GraphQL, o app consome `@repo/graphql` (veja `references/graphql-client.md` da skill mobile).
2. **Uma versão de React no repo inteiro**: o React Native fixa a versão exata e o Next dos outros apps precisa seguir. No `package.json` da raiz:
   ```json
   "pnpm": { "overrides": { "react": "19.2.3", "react-dom": "19.2.3", "@types/react": "~19.2.2" } }
   ```
   Upgrade de SDK do Expo = subir essas versões e testar os apps Next junto.
3. **Dockerfile** (stage `deps`): copie o `package.json` do mobile para o lockfile bater e exclua o workspace do install (linhas comentadas no template):
   ```dockerfile
   COPY apps/mobile/package.json ./apps/mobile/package.json
   RUN pnpm install --frozen-lockfile --filter "!mobile"
   ```
   Mesmo ajuste no `Dockerfile.dev`. Sem o filtro, a imagem baixa o React Native inteiro (centenas de MB) à toa.
4. **`.dockerignore`**: `apps/mobile/*` seguido de `!apps/mobile/package.json` (linhas comentadas no template). Exceção: com o target `mobile-web` (subdomínio m.), veja `docker.md`.
5. **Compose e nginx**: nada, salvo o `mobile-web` (skill `spa-app-shell`). O app fala com a API pública (`https://api.<dominio>`); rota atrás de autenticação de borda (Cloudflare Access) é inalcançável pelo app.
6. **Turborepo**: `typecheck`, `test`, `lint` do mobile entram no `turbo run`; não defina `build` no mobile. `@repo/api-contract` compilado exige `dependsOn: ["^build"]` no `typecheck` e no `test` (já no template).
7. **Metro**: `expo/metro-config` acha a raiz do workspace sozinho. Com pnpm estrito, dependências que o Babel/Metro resolvem a partir do app precisam estar declaradas no app (skill `react-native-mobile-app`). `node-linker=hoisted` só como último recurso (afeta o repo todo; revalide os builds Docker).
8. **CI**: typecheck e testes do mobile rodam no job de checks, não no deploy. O deploy do servidor continua sem saber que o app existe.

Verificação rápida:

```bash
pnpm install && pnpm --filter @repo/api-contract build
pnpm --filter mobile typecheck && pnpm --filter mobile test
docker compose --env-file .env.ci build backend        # imagem continua sem react-native
```
