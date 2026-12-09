#!/usr/bin/env bash
# scripts/desktop/package-win-linux.sh: instaladores do Windows (NSIS) e do Linux (deb +
# AppImage) a partir de Linux, com a imagem oficial do electron-builder com wine (o wine só
# grava ícone e versão no .exe). Precisa do `pnpm --filter desktop build` antes e, se o app
# embute binários nativos, deles em apps/desktop/resources/bin/{win32,linux}-x64.
# Saída em apps/desktop/dist.
#
# Uso: bash scripts/desktop/package-win-linux.sh [--dir]   (--dir: só as pastas, sem instalador;
#      bom para a CI de PR)
# O workspace é montado no mesmo caminho: num runner com Docker-in-Docker, o Docker enxerga o _work.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# Fixe por digest: a tag da imagem muda de conteúdo sem aviso
IMAGE="${EB_IMAGE:-electronuserland/builder:22-wine}"
CACHE="${ELECTRON_BUILDER_HOME:-$ROOT/.cache/electron-builder-home}"
mkdir -p "$CACHE"

[[ -f "$ROOT/apps/desktop/out/main/index.js" ]] || { echo "rode antes: pnpm --filter desktop build" >&2; exit 1; }
if [[ -f "$ROOT/apps/desktop/scripts/verify-binaries.mjs" ]]; then
  node "$ROOT/apps/desktop/scripts/verify-binaries.mjs" --strict --platform=win32-x64
  node "$ROOT/apps/desktop/scripts/verify-binaries.mjs" --strict --platform=linux-x64
fi

# Assinatura do Windows: só passa adiante se existir
env_args=()
for v in WIN_CSC_LINK WIN_CSC_KEY_PASSWORD; do [[ -n "${!v:-}" ]] && env_args+=(-e "$v"); done

docker run --rm \
  -u "$(id -u):$(id -g)" \
  -e HOME=/eb-home -v "$CACHE:/eb-home" \
  ${env_args[@]+"${env_args[@]}"} \
  -v "$ROOT:$ROOT" -w "$ROOT/apps/desktop" \
  "$IMAGE" \
  node_modules/.bin/electron-builder --config electron-builder.config.cjs --win --linux --publish never "$@"

ls -la "$ROOT/apps/desktop/dist"
