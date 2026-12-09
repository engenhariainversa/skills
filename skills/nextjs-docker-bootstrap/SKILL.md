---
name: nextjs-docker-bootstrap
description: Cria e roda um projeto Next.js (App Router, TypeScript, Tailwind, pnpm) usando SOMENTE Docker, sem instalar Node, nvm ou pnpm na máquina. Use sempre que o usuário pedir para "criar um projeto Next", "iniciar uma landing page", "subir um app React/Next", "configurar Docker para o Next", "docker dev com hot reload" ou quando for rodar npm/pnpm/next em uma máquina onde o Node não está instalado. Também use para adicionar Dockerfile e docker-compose (dev + prod) em um Next.js já existente, ou quando o `next build` quebra dentro do Docker (fontes do Google, NODE_ENV, "use server", instrumentation.ts, .env do monorepo).
---

# Next.js só com Docker

## Por que assim

A máquina host fica limpa: nada de nvm, versões de Node divergentes ou `node_modules` global. Tudo (scaffold, `pnpm install`, `next build`, lint) roda dentro de `node:22-alpine`. O mesmo `Dockerfile` serve o dev com hot reload e a imagem enxuta de produção (`output: "standalone"`), então o que você testa é o que vai pro ar.

Antes de instalar qualquer runtime no host, pergunte: **"vai rodar via Docker? quer compose de dev com hot reload?"**. A resposta padrão é sim.

## Passo a passo

### 1. Confirme o ambiente

```bash
docker version --format '{{.Server.Version}}' && docker compose version
ls -la   # pasta vazia? já tem package.json?
```

Se já existir um Next.js, pule para o passo 3.

### 2. Scaffold dentro de um container

Rode o `create-next-app` num container descartável, como o usuário do host (evita `node_modules` como root):

```bash
docker run --rm -it --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD:/app" -w /app node:22-alpine \
  npx --yes create-next-app@latest . --ts --tailwind --eslint --app --src-dir \
  --import-alias "@/*" --use-pnpm --skip-install
```

Depois gere o lockfile e o `node_modules` (útil para o editor ter os tipos e para você ler `node_modules/next/dist/docs`, que o `AGENTS.md` gerado manda consultar):

```bash
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e COREPACK_HOME=/tmp/corepack \
  -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 -v "$PWD:/app" -w /app node:22-alpine \
  sh -c "corepack pnpm@10 install"
rm -rf .pnpm-store   # pnpm às vezes deixa a store no projeto quando HOME=/tmp
```

Dica: `corepack pnpm@<versão> <comando>` funciona sem `corepack enable` (que tenta escrever em `/usr/local/bin` e falha sem root).

### 3. Arquivos de Docker

Copie os templates de `assets/` para a raiz do projeto e ajuste o que estiver marcado com `<app>`:

| Arquivo | Para quê |
|---|---|
| `assets/Dockerfile` | multi-stage: `deps` → `dev` (hot reload) / `build` (`NODE_ENV=production`, `GIT_SHA`/`BUILD_TIME`) → `runner` (standalone, usuário sem root) |
| `assets/docker-compose.yml` | profiles `dev` (porta local, código montado) e `prod` (imagem final, volume de dados, healthcheck em Node) |
| `assets/.dockerignore` | mantém `node_modules`, `.next`, `.env*` e `data` fora do contexto de build |
| `assets/next.config.ts` | `output: "standalone"`, obrigatório para o stage `runner` |

Também garanta em `package.json`:

```json
"packageManager": "pnpm@10.33.0",
"scripts": { "docker:dev": "docker compose --profile dev up --build", "docker:prod": "docker compose --profile prod up -d --build" }
```

E em `.gitignore`: `/data`, `/.pnpm-store`, `!.env.example` (o scaffold ignora `.env*` inteiro).

Detalhes que importam no compose de dev:

- `.:/app` monta o código, mas `node_modules` e `.next` ficam em **volumes nomeados**. Sem isso o `node_modules` do host (ou a falta dele) sobrescreve o da imagem.
- `WATCHPACK_POLLING=true` no stage `dev`: sem polling o hot reload não percebe alterações em volumes montados em várias configurações de Docker.
- Publique a porta como `127.0.0.1:<porta>:3000` e verifique se ela está livre (`docker ps --format '{{.Ports}}'`), outro projeto pode já estar na 3000.

Detalhes que importam na imagem de produção:

- **Fontes locais** (`next/font/local`, woff2 no repo). `next/font/google` baixa as fontes durante o `next build` e quebra o build no runner quando a rede oscila. Fontes da marca: skill `web-design-system`.
- **`NODE_ENV=production` no stage de build**, explícito. Herdar `development` quebra o pré-render do `/404`.
- **`NEXT_PUBLIC_*` como `ARG` sem default**, com `test -n` que falha o build se vierem vazias: são embutidas no bundle, `environment` do container não muda nada.
- **`GIT_SHA`/`BUILD_TIME`** como build args viram `NEXT_PUBLIC_APP_VERSION`/`NEXT_PUBLIC_BUILD_TIME`: mostre a versão no app para saber o que está no ar. O deploy passa `GIT_SHA=$(git rev-parse --short HEAD) BUILD_TIME=$(date -u +%FT%TZ)`.
- **Healthcheck com `node -e "fetch(...)"`**, sem `curl` (a imagem não tem), em `127.0.0.1`. Sem ele, `up --wait` só espera "running".
- **Standalone não leva `public/` nem `.next/static`**: o runner copia os dois; `public/` precisa de um arquivo versionado.

### 4. Rode tooling sempre dentro do container

```bash
docker compose --profile dev up --build            # dev em http://localhost:<porta>
docker compose --profile dev exec dev pnpm lint
docker compose --profile dev exec dev pnpm add zod
```

Sem compose no ar, use o `docker run` do passo 2 trocando o comando (`corepack pnpm@10 build`, `... lint`).

### 5. Valide antes de entregar

1. `corepack pnpm@10 build` no container termina com as rotas listadas e sem erro de tipos (no container de dev: `exec -e NODE_ENV=production dev pnpm build`). Confira o símbolo de cada rota: página que lê dados em runtime marcada `○ (Static)` congelou o fallback do build. Erros do tipo `Cannot find name 'LayoutProps'` antes do primeiro build são normais: esses tipos globais são gerados pelo próprio `next build`/`next dev`.
2. Suba a imagem `runner` e faça um `curl` na home:

```bash
docker compose --profile prod up -d --build --wait     # espera o healthcheck
docker compose --profile prod exec app node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.status<500?0:1))"
```

3. Se o app grava arquivos (uploads, JSON de inscrições), aponte para `DATA_DIR` e monte um volume; o filesystem do container some no próximo deploy.

## Armadilhas conhecidas

Antes de depurar um erro de build ou de runtime, procure a mensagem em `references/pitfalls.md`. Os que mais aparecem:

- `next/font/google` no build Docker (use fontes locais);
- `NODE_ENV=development` no `next build` (`/404` quebra);
- `"use server"` só exporta funções async (constante exportada derruba o build);
- função passada de Server Component para Client Component;
- `instrumentation.ts`: toda função que faz `import()` de código de servidor começa com `if (process.env.NEXT_RUNTIME !== 'nodejs') return;`, senão o código Node entra no bundle Edge;
- em monorepo, o `.env` da raiz não chega ao Next em `apps/<x>` (rode pelo compose ou use `loadEnvConfig` com `forceReload`);
- `public/` vazia some no checkout e o `COPY` da imagem falha.

Next.js dentro de um monorepo pnpm + Turborepo (vários apps, Dockerfile multi-target, migrations): skill `monorepo-setup`.

## Próximos passos comuns

- Publicar atrás de um proxy com domínio: skill `docker-nginx-cloudflare-proxy`.
- Deploy automático no push: skill `github-selfhosted-deploy`.
- Formulário com Server Action e persistência simples: skill `nextjs-server-action-form`.
