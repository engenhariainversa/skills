#!/usr/bin/env bash
# Guarda dos jobs de CI que usam Docker: só seguem no Docker isolado da CI (dind).
# Se este Docker enxerga containers da produção, o job está no daemon errado e para antes de
# criar, parar ou remover qualquer coisa. Primeiro passo de todo job que usa docker:
#   PROD_CONTAINERS='<app>-app|<app>-db-1|proxy-nginx|proxy-cloudflared' bash scripts/assert-ci-docker.sh
set -euo pipefail

: "${PROD_CONTAINERS:?defina PROD_CONTAINERS (regex com os nomes dos containers de produção)}"
prod="$(docker ps -a --format '{{.Names}}' | grep -xE "$PROD_CONTAINERS" || true)"
if [[ -n "$prod" ]]; then
  echo "::error::este Docker enxerga containers de produção ($(echo "$prod" | tr '\n' ' ')); a CI só roda no Docker isolado" >&2
  exit 1
fi
# Tudo que a CI cria tem prefixo próprio: a limpeza só apaga o que começa com ele.
[[ "${COMPOSE_PROJECT_NAME:-}" == test-ci-* ]] || {
  echo "::error::COMPOSE_PROJECT_NAME precisa começar com test-ci- (está \"${COMPOSE_PROJECT_NAME:-}\")" >&2
  exit 1
}
echo "ok: Docker isolado da CI ($(docker info --format '{{.Name}}'))"
