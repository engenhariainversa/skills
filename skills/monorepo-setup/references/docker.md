# Docker no monorepo: Dockerfile, compose de produção e overlays

Leia ao montar ou mudar o `Dockerfile`, o `docker-compose.yml` ou um overlay de ambiente. Templates em `assets/docker/`.

## Dockerfile multi-target

```
base ─► deps ─► source ─► packages-build ─┬─► backend-build ─► backend      (node dist/main.js)
                                          └─► next-build-base ─┬─► cms-build ─► cms       (standalone)
                                                               └─► landing-build ─► landing
```

| Regra | Por quê |
|---|---|
| `deps` copia `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `package.json`, `packages/` inteiro e **o `package.json` de todo app em `apps/*`**, inclusive o mobile | O `--frozen-lockfile` compara o lockfile com os manifests presentes; faltando um app, o install falha. O job `dockerfile-manifests` do `pr-check.yml` acusa o app esquecido |
| Mobile fora do install: `pnpm install --frozen-lockfile --filter "!mobile"` e `apps/mobile/*` + `!apps/mobile/package.json` no `.dockerignore` | Sem o filtro a imagem baixa o React Native inteiro à toa; sem o `.dockerignore`, mudar o app mobile invalida o build dos apps web |
| `packages-build` builda os packages consumidos via `dist/` (`@repo/database`, `@repo/api-contract`...) | O backend (CommonJS) e o mobile não transpilam dependências; sem o `dist/` o build do app quebra com "Cannot find module" |
| `NEXT_PUBLIC_*` como `ARG` **sem default** + `RUN test -n "$VAR" \|\| exit 1` | O Next embute essas variáveis no bundle no `next build`. Default de localhost ou valor vazio gera uma imagem que só falha no navegador. Mudar a URL exige rebuild, não restart |
| `ARG GIT_SHA=dev` / `ARG BUILD_TIME=` viram `NEXT_PUBLIC_APP_VERSION` / `NEXT_PUBLIC_BUILD_TIME` | O app mostra a versão no ar (rodapé, menu de perfil). O deploy passa `GIT_SHA=$(git rev-parse --short HEAD)` e `BUILD_TIME=$(date -u +%FT%TZ)` |
| `ENV NODE_ENV=production` no stage de build do Next | Herdar `development` (container de dev, shell do agente) quebra o pré-render do `/404` com `<Html> should not be imported outside of pages/_document` |
| Runtime Next = `.next/standalone` + `.next/static` + `public/`, com `output: 'standalone'` e `outputFileTracingRoot` na raiz (`assets/next/next.config.ts`) | Imagem pequena, sem `node_modules` inteiro. O standalone **não** leva `public/` nem `.next/static`: copie os dois à mão, senão imagens e CSS somem em produção |
| Toda pasta citada num `COPY` tem ao menos um arquivo versionado (`public/robots.txt`) | O git não guarda pasta vazia: o build passa na máquina de quem criou a pasta e falha no runner com `"/app/apps/<app>/public": not found` |
| Runtimes rodam como `USER node`; pasta de volume criada com `chown node:node` antes do `USER` | Volume nomeado novo herda o dono da pasta da imagem. Volume antigo criado como root: `docker run --rm -v <volume>:/v alpine chown -R 1000:1000 /v` uma vez |
| pnpm instalado com `npm install -g pnpm@<versão>` no `base` | O corepack guarda o pnpm no HOME de quem buildou (root) e tentaria baixar de novo quando o runtime (`node`) roda `pnpm` (ex.: o passo de migrations do deploy) |
| Backend sem migrations no `CMD` | Elas são um passo do deploy num container avulso (`references/migrations.md`) |
| Fontes com `next/font/local` (woff2 no repo), nunca `next/font/google` | `next/font/google` baixa as fontes durante o `next build`; rede instável no runner quebra o build com erro que parece de código (`Can't resolve '@vercel/turbopack-next/internal/font/google/font'`, `Cannot read properties of null (reading '1')`). Fontes e tokens: skill `web-design-system` |

## Compose de produção (`docker-compose.yml`)

- **`${VAR:?VAR is required}`** em toda variável obrigatória: o compose recusa subir sem ela, em vez de subir
  com string vazia e falhar na primeira requisição. Opcional usa `${VAR:-padrão}`.
- **Healthcheck em todos os serviços**, inclusive os Next. Sem healthcheck, `up --wait` e
  `depends_on: condition: service_healthy` só esperam "running", e o deploy declara sucesso com o app ainda
  morrendo no boot. As imagens não têm `curl`/`wget` garantidos; use o Node:
  - HTTP: `["CMD", "node", "-e", "fetch('http://127.0.0.1:<porta>/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]`
  - app Next sem rota de health: mesma coisa em `/` com `r.status<500`;
  - só TCP: `node -e "require('net').createConnection(<porta>,'127.0.0.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))"`;
  - `127.0.0.1`, não `localhost`: o Next standalone escuta em IPv4 (`HOSTNAME=0.0.0.0`) e `localhost` pode resolver para `::1`.
- **Portas em `127.0.0.1:`** na base: nada exposto na rede local por engano. O overlay do servidor zera as portas.
- **`NEXT_PUBLIC_*` só em `build.args`**: em `environment` não mudam nada no browser.
- **SSR fala com a API pela rede do compose** (`http://backend:4050`), não pela URL pública: evita a volta pela
  borda (Cloudflare, Access) e funciona com a API atrás de autenticação de borda.
- **Postgres com `-c timezone=UTC`** e sem porta publicada.
- **Uploads em volume nomeado** com `UPLOADS_DIR` apontando para o mesmo caminho do mount.

## Overlay por ambiente (`docker-compose.<ambiente>.yml`)

`assets/docker/docker-compose.prod.yml`. Entra por cima da base com `-f docker-compose.yml -f docker-compose.<ambiente>.yml`:

- **`name:` fixo** (`<projeto>-<ambiente>`): o nome do projeto deixa de depender da pasta do checkout. Sem isso,
  um checkout em outra pasta (outro runner, worktree) sobe uma segunda stack com volumes vazios.
- **`container_name` fixo** nos serviços públicos: é o nome que o nginx do proxy resolve.
- **Rede externa `proxy`** + **`ports: !reset []`** (Compose ≥ 2.24): o serviço é alcançado só pelo proxy.
- Origens de CORS e URLs públicas do ambiente ficam no overlay ou no `.env` do servidor, nunca no código.

Com um ambiente só, o `docker-compose.override.yml` da skill `docker-nginx-cloudflare-proxy` é a mesma ideia
(carregado sem `-f`). Com mais de um, prefira o arquivo por ambiente passado explicitamente no deploy.
Vhost, túnel e DNS: `docker-nginx-cloudflare-proxy`. Pipeline (gerar `.env` fora do checkout, migrations,
`up --wait`, health, rollback): `github-selfhosted-deploy`.

## Target opcional `mobile-web` (subdomínio m.)

Quando o app Expo também roda no navegador do celular, ele vira um target estático servido por nginx. Quando
usar, quais rotas, o redirecionamento por dispositivo e o vhost: skill `spa-app-shell`. O que muda no Dockerfile:

```dockerfile
# Install próprio: o `deps` deixa o mobile de fora. Mesmos manifests do `deps`.
FROM base AS mobile-web-build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/ ./packages/
COPY apps/backend/package.json ./apps/backend/package.json
# ... um COPY por app, como no deps ...
COPY apps/mobile/package.json ./apps/mobile/package.json
RUN pnpm install --frozen-lockfile --filter "mobile..."
COPY apps/mobile/ ./apps/mobile/
RUN pnpm turbo run build --filter "mobile^..."
# EXPO_PUBLIC_* também vão para o bundle: obrigatórias no build.
ARG EXPO_PUBLIC_API_URL
RUN test -n "$EXPO_PUBLIC_API_URL" || (echo "build arg EXPO_PUBLIC_API_URL é obrigatório" >&2 && exit 1)
ENV EXPO_PUBLIC_API_URL=$EXPO_PUBLIC_API_URL
RUN pnpm --filter mobile exec expo export -p web --output-dir dist-web

FROM nginx:1.27-alpine AS mobile-web
COPY apps/mobile/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=mobile-web-build /app/apps/mobile/dist-web /usr/share/nginx/html
```

Com esse target, o `.dockerignore` não pode excluir `apps/mobile/*` (o `COPY apps/mobile/` precisaria do código).
Exclua só `apps/mobile/node_modules`, `apps/mobile/ios`, `apps/mobile/android`, `apps/mobile/dist-web`, e tire o
mobile do stage `source` com `COPY --exclude=apps/mobile . .` (exige `# syntax=docker/dockerfile:1.7-labs` ou
frontend mais novo), para mudanças no app não invalidarem os builds web. Na imagem nginx o healthcheck pode
usar `wget` (o busybox do alpine traz).

## Lições

- **App novo sem linha no `deps`**: `ERR_PNPM_OUTDATED_LOCKFILE` / lockfile inconsistente só no build da imagem.
  Como evitar: job `dockerfile-manifests` do `pr-check.yml`.
- **`COPY` de pasta vazia**: `failed to calculate checksum ... "/app/apps/<app>/public": not found` no runner,
  build verde na máquina de quem criou. Como evitar: arquivo versionado em toda pasta copiada.
- **Dependência só em `@types`**: typecheck e testes passam, o container cai em loop com `Cannot find module 'x'`.
  pnpm estrito não deixa o app importar dependência de dependência. Como evitar: declarar em `dependencies` do
  app e o `pr-check` subir as imagens de produção (CI verde ≠ boot bom). Conferir uma:
  `docker run --rm -w /app/apps/backend <imagem> node -e "require('x')"`.
- **Provider Nest sem registro**: só aparece no `NestFactory.create`, isto é, no boot. Mesmo remédio: subir a imagem no CI.
- **`next build` com `NODE_ENV=development`**: falha no `/404`. No container de dev, build com
  `docker compose -f docker-compose.dev.yml run --rm -e NODE_ENV=production <serviço> pnpm --filter <app> build`.
- **Healthcheck ausente num serviço**: `up --wait` volta verde e o serviço reinicia em loop logo depois.
- **`next/font/google` no build**: ver tabela acima; mais armadilhas do Next em Docker na skill `nextjs-docker-bootstrap`.
