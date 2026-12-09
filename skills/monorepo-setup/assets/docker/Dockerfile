# syntax=docker/dockerfile:1
# Um Dockerfile, um target por app: docker build --target <app> .
# O docker-compose.yml escolhe o target de cada serviço. Porquês: references/docker.md.

# ============================================================
# Base — Node 22 + pnpm (openssl: o Prisma exige no alpine)
# pnpm via npm -g, não corepack: o binário fica em /usr/local e roda como
# qualquer usuário, sem download em runtime (o corepack guarda o pnpm no HOME
# de quem fez o build, e os runtimes rodam como `node`).
# ============================================================
FROM node:22-alpine AS base
RUN apk add --no-cache openssl \
  && npm install -g pnpm@10.33.0 \
  && npm cache clean --force
ENV NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
WORKDIR /app

# ============================================================
# Deps — só manifests + packages/, para a camada de install invalidar
# apenas quando dependências mudam.
# TODO apps/*/package.json entra aqui, inclusive o do mobile: faltando um,
# `--frozen-lockfile` falha. O pr-check.yml confere que nenhum ficou de fora.
# ============================================================
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/ ./packages/
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/cms/package.json ./apps/cms/package.json
COPY apps/landing/package.json ./apps/landing/package.json
# Com app mobile (Expo): descomente as duas linhas e apague o install de baixo.
# O mobile entra só para o lockfile bater; o install pula o React Native.
# COPY apps/mobile/package.json ./apps/mobile/package.json
# RUN pnpm install --frozen-lockfile --filter "!mobile"
RUN pnpm install --frozen-lockfile

# ============================================================
# Source — monorepo inteiro sobre deps (o .dockerignore tira node_modules,
# .next, dist, .env* e o código do mobile)
# ============================================================
FROM deps AS source
COPY . .

# ============================================================
# Packages compilados (consumidos via dist/): Prisma client + tsc.
# Package com `build` que um app de produção importa ganha uma linha aqui.
# ============================================================
FROM source AS packages-build
RUN pnpm --filter @repo/database build
# RUN pnpm --filter @repo/api-contract build

# ============================================================
# Backend (NestJS — porta 4050)
# Migrations NÃO rodam no boot. O deploy roda, num container avulso e antes
# de recriar os serviços:
#   docker compose run --rm --no-deps backend pnpm --filter @repo/database db:migrate:deploy
# Se falhar, a versão antiga segue no ar (skill github-selfhosted-deploy).
# ============================================================
FROM packages-build AS backend-build
RUN pnpm --filter backend build

FROM base AS backend
ENV NODE_ENV=production PORT=4050
COPY --from=backend-build /app/node_modules ./node_modules
COPY --from=backend-build /app/packages ./packages
COPY --from=backend-build /app/apps/backend/node_modules ./apps/backend/node_modules
COPY --from=backend-build /app/apps/backend/dist ./apps/backend/dist
COPY apps/backend/package.json ./apps/backend/package.json
COPY package.json pnpm-workspace.yaml ./
# Pasta do volume de uploads já com dono `node`: volume nomeado novo herda o dono da imagem.
RUN mkdir -p /app/apps/backend/uploads && chown node:node /app/apps/backend/uploads
USER node
EXPOSE 4050
CMD ["node", "apps/backend/dist/main.js"]

# ============================================================
# Apps Next — build comum
# NEXT_PUBLIC_* são embutidas no bundle durante o `next build`: entram como
# ARG sem default e o build falha se vierem vazias (senão a imagem sai
# apontando para lugar nenhum e só se descobre no navegador).
# NODE_ENV=production explícito: herdar `development` quebra o pré-render do /404.
# ============================================================
FROM packages-build AS next-build-base
ENV NODE_ENV=production
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_GRAPHQL_PATH=/graphql
# Versão exibida no app: o deploy passa o SHA do commit e a hora do build.
ARG GIT_SHA=dev
ARG BUILD_TIME=
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_GRAPHQL_PATH=$NEXT_PUBLIC_GRAPHQL_PATH \
    NEXT_PUBLIC_APP_VERSION=$GIT_SHA \
    NEXT_PUBLIC_BUILD_TIME=$BUILD_TIME
RUN test -n "$NEXT_PUBLIC_API_URL" || (echo "build arg NEXT_PUBLIC_API_URL é obrigatório" >&2 && exit 1)

# ---- CMS (4051)
FROM next-build-base AS cms-build
RUN pnpm --filter cms build

# Runtime standalone (next.config: output 'standalone' + outputFileTracingRoot na raiz).
# O standalone não leva public/ nem .next/static: os dois são copiados à mão.
# public/ precisa de ao menos um arquivo versionado (o git não guarda pasta vazia).
FROM node:22-alpine AS cms
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=4051
WORKDIR /app
COPY --from=cms-build --chown=node:node /app/apps/cms/.next/standalone ./
COPY --from=cms-build --chown=node:node /app/apps/cms/.next/static ./apps/cms/.next/static
COPY --from=cms-build --chown=node:node /app/apps/cms/public ./apps/cms/public
USER node
EXPOSE 4051
CMD ["node", "apps/cms/server.js"]

# ---- Landing (4052)
FROM next-build-base AS landing-build
RUN pnpm --filter landing build

FROM node:22-alpine AS landing
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=4052
WORKDIR /app
COPY --from=landing-build --chown=node:node /app/apps/landing/.next/standalone ./
COPY --from=landing-build --chown=node:node /app/apps/landing/.next/static ./apps/landing/.next/static
COPY --from=landing-build --chown=node:node /app/apps/landing/public ./apps/landing/public
USER node
EXPOSE 4052
CMD ["node", "apps/landing/server.js"]

# ============================================================
# Opcional: app mobile na web (subdomínio m.), target `mobile-web`:
# `expo export -p web` servido por nginx próprio. O snippet do target está em
# references/docker.md; o subdomínio e o redirecionamento, na skill spa-app-shell.
# ============================================================
