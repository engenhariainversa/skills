#!/bin/sh
# Boot do container de dev do backend (vai para docker/dev-entrypoint.sh no repo).
#
#   1. pnpm install      — no-op quando a imagem já está em dia; pega lockfile novo sem rebuild.
#   2. build dos packages — os `dist/` de @repo/* precisam existir antes do backend e do seed.
#   3. prisma generate   — client da plataforma do container.
#   4. migrate deploy    — leva o Postgres do compose até a última migration, sem prompt.
#   5. seed              — idempotente; roda em todo boot. Primeiro o de produção (papéis,
#                          configurações), depois o de dev (demo). Nenhum cria admin: o primeiro
#                          admin passa pelo /setup do admin, como em produção.
#   6. dev               — `pnpm --filter backend dev`.
#
# Qualquer argumento substitui o passo 6, com o banco já migrado:
#   docker compose -f docker-compose.dev.yml run --rm backend pnpm --filter backend test
set -eu
cd /app

log() { printf '\n> %s\n' "$*"; }

log "pnpm install"
pnpm install --frozen-lockfile --prefer-offline

log "build dos packages"
pnpm turbo run build --filter='./packages/*'

log "prisma generate"
pnpm --filter @repo/database db:generate

log "migrate deploy"
pnpm --filter @repo/database db:migrate:deploy

log "seed"
pnpm --filter @repo/database db:seed
pnpm --filter @repo/database db:seed:dev

if [ "$#" -gt 0 ]; then
  log "$*"
  exec "$@"
fi

log "dev"
exec pnpm --filter backend dev
