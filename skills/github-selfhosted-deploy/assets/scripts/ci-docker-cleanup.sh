#!/usr/bin/env bash
# Tira do Docker da CI o que um job anterior (cancelado ou com falha) deixou: só nomes test-ci-*
# e o projeto compose da CI. Roda a guarda antes, então nunca toca no Docker de produção.
set -euo pipefail

bash "$(dirname "$0")/assert-ci-docker.sh" >/dev/null
docker ps -aq --filter name='^test-ci-' | xargs -r docker rm -f >/dev/null
docker network ls -q --filter name='^test-ci-' | xargs -r docker network rm >/dev/null
docker compose -p "$COMPOSE_PROJECT_NAME" down -v --remove-orphans >/dev/null 2>&1 || true
echo "ok: Docker da CI limpo"
