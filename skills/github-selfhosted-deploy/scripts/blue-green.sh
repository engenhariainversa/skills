#!/usr/bin/env bash
# Deploy blue/green de UM serviço atrás do nginx do proxy (variante; references/blue-green.md).
#
# Sobe a cor inativa, espera o healthcheck dela, troca o vhost do proxy para ela (nginx -t antes
# do reload) e só depois aposenta a cor antiga, com 30 s de graça para as requisições em curso.
# Qualquer falha antes da troca (build, health, nginx -t) deixa a cor antiga servindo: não há
# janela sem resposta. A cor antiga fica PARADA, não removida: o rollback é um `docker start`.
#
# Uso (copie para deploy/blue-green.sh no repo do app):
#   bash deploy/blue-green.sh              # build + troca para a cor inativa
#   bash deploy/blue-green.sh --rollback   # volta para a outra cor (parada)
#   DRY_RUN=1 bash deploy/blue-green.sh    # só mostra a sequência
#
# Env:
#   APP              prefixo dos containers: <APP>-blue / <APP>-green (obrigatório)
#   SERVICE          prefixo dos serviços no compose: <SERVICE>-blue / -green (padrão app)
#   VHOST_TEMPLATE   template do vhost com __APP_HOST__ (padrão deploy/nginx/<APP>.conf.tmpl)
#   PROXY_CONF       vhost instalado no proxy (obrigatório; ex.: /srv/proxy/nginx/conf.d/<app>.conf)
#   PROXY_CONTAINER  container do nginx do proxy (padrão proxy-nginx)
#   STATE_DIR        cor ativa, vhost renderizado e backup (padrão .blue-green, no .gitignore)
#   COMPOSE_ARGS     argumentos do compose (padrão "-f docker-compose.yml -f docker-compose.prod.yml")
#   HEALTH_TRIES     tentativas de 5 s (padrão 40); GRACE (s, padrão 30)
set -euo pipefail

APP="${APP:?defina APP (prefixo dos containers)}"
SERVICE="${SERVICE:-app}"
VHOST_TEMPLATE="${VHOST_TEMPLATE:-deploy/nginx/$APP.conf.tmpl}"
PROXY_CONF="${PROXY_CONF:?defina PROXY_CONF (vhost instalado no proxy)}"
PROXY_CONTAINER="${PROXY_CONTAINER:-proxy-nginx}"
STATE_DIR="${STATE_DIR:-.blue-green}"
STATE_FILE="$STATE_DIR/active-color"
HEALTH_TRIES="${HEALTH_TRIES:-40}"
GRACE="${GRACE:-30}"
DRY_RUN="${DRY_RUN:-0}"
read -r -a COMPOSE <<< "docker compose ${COMPOSE_ARGS:--f docker-compose.yml -f docker-compose.prod.yml}"

log() { echo "[blue-green] $*"; }
run() { # run <descrição> <cmd...>: executa, ou só imprime em DRY_RUN
  local desc="$1"; shift
  if [ "$DRY_RUN" = 1 ]; then log "DRY_RUN: $desc"; printf ' +'; printf ' %q' "$@"; printf '\n'
  else log "$desc"; "$@"; fi
}

mkdir -p "$STATE_DIR"

# Fonte da verdade, em ordem: (1) para qual container o vhost NO AR aponta (é o que serve tráfego);
# (2) a última cor gravada; (3) docker ps. Comentários saem antes, para uma cor citada num
# comentário nunca passar por ativa. Imprime blue / green / none.
detect_active() {
  local conf match names
  if [ -f "$PROXY_CONF" ]; then
    conf=$(grep -vE '^[[:space:]]*#' "$PROXY_CONF" || true)
    match=$(grep -oE "set[[:space:]]+\\\$[A-Za-z0-9_]+[[:space:]]+$APP-(blue|green);" <<< "$conf" | grep -oE '(blue|green);$' | tr -d ';' | head -n1 || true)
    [ -n "$match" ] && { echo "$match"; return; }
  fi
  [ -s "$STATE_FILE" ] && { cat "$STATE_FILE"; return; }
  names=$(docker ps --format '{{.Names}}')
  if grep -qx "$APP-blue" <<< "$names"; then echo blue
  elif grep -qx "$APP-green" <<< "$names"; then echo green
  else echo none; fi
}

# Uma cor rodando que NÃO é a do vhost é sobra de um run interrompido: para antes de tudo.
cleanup_leftover() {
  local active="$1" other names
  names=$(docker ps --format '{{.Names}}')
  for other in blue green; do
    if [ "$other" != "$active" ] && grep -qx "$APP-$other" <<< "$names"; then
      run "parar sobra $APP-$other (o vhost serve '$active')" "${COMPOSE[@]}" stop "$SERVICE-$other"
    fi
  done
}

# Falha rápido se o container nem está rodando. Em falha: logs, para SÓ a cor nova, sai 1.
wait_healthy() {
  local c="$APP-$1" i st
  [ "$DRY_RUN" = 1 ] && { log "DRY_RUN: esperar $c healthy (${HEALTH_TRIES}x5s)"; return 0; }
  for i in $(seq 1 "$HEALTH_TRIES"); do
    [ "$(docker inspect -f '{{.State.Running}}' "$c" 2>/dev/null || echo false)" = true ] || { log "$c não está rodando"; break; }
    st=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}sem-healthcheck{{end}}' "$c")
    log "tentativa $i: $c = $st"
    [ "$st" = healthy ] && return 0
    [ "$st" = sem-healthcheck ] && { log "$c sem healthcheck no compose: não dá para saber se subiu"; break; }
    sleep 5
  done
  docker logs --tail=100 "$c" || true
  "${COMPOSE[@]}" stop "$SERVICE-$1" || true
  log "$c não ficou healthy; a cor anterior segue servindo"
  exit 1
}

# Renderiza o template, troca o vhost, nginx -t; se o teste falhar, volta o vhost anterior.
# Rascunho e backup ficam em STATE_DIR, nunca ao lado dos vhosts (o include *.conf os carregaria).
switch_proxy() {
  local c="$APP-$1" rendered="$STATE_DIR/vhost.new" backup="$STATE_DIR/vhost.bak"
  if [ "$DRY_RUN" = 1 ]; then log "DRY_RUN: render $VHOST_TEMPLATE -> $c; nginx -t; reload"; return 0; fi
  sed "s/__APP_HOST__/$c/" "$VHOST_TEMPLATE" > "$rendered"
  [ -f "$PROXY_CONF" ] && cp "$PROXY_CONF" "$backup"
  cp "$rendered" "$PROXY_CONF"
  if ! docker exec "$PROXY_CONTAINER" nginx -t; then
    log "nginx -t falhou; vhost anterior restaurado"
    if [ -f "$backup" ]; then cp "$backup" "$PROXY_CONF"; else rm -f "$PROXY_CONF"; fi
    exit 1
  fi
  docker exec "$PROXY_CONTAINER" nginx -s reload
}

write_state() { if [ "$DRY_RUN" = 1 ]; then log "DRY_RUN: $1 > $STATE_FILE"; else echo "$1" > "$STATE_FILE"; fi; }

deploy() {
  local active target
  active=$(detect_active); cleanup_leftover "$active"
  if [ "$active" = blue ]; then target=green; else target=blue; fi
  log "ativa: $active, alvo: $target"
  run "build + subir $SERVICE-$target" "${COMPOSE[@]}" up -d --build --no-deps "$SERVICE-$target"
  wait_healthy "$target"
  switch_proxy "$target"
  write_state "$target"
  if [ "$active" != none ]; then
    run "graça de ${GRACE}s antes de aposentar $active" sleep "$GRACE"
    run "parar $SERVICE-$active (fica para rollback)" "${COMPOSE[@]}" stop "$SERVICE-$active"
  fi
  log "ativa: $target"
}

rollback() {
  local current target
  current=$(detect_active); cleanup_leftover "$current"
  case "$current" in blue) target=green ;; green) target=blue ;; *) log "sem cor ativa para voltar ($current)"; exit 1 ;; esac
  if [ "$DRY_RUN" != 1 ] && ! docker ps -a --format '{{.Names}}' | grep -qx "$APP-$target"; then
    log "$APP-$target não existe: não há cor parada para voltar"; exit 1
  fi
  run "iniciar $APP-$target" docker start "$APP-$target"
  wait_healthy "$target"
  switch_proxy "$target"
  write_state "$target"
  run "parar $SERVICE-$current" "${COMPOSE[@]}" stop "$SERVICE-$current"
  log "ativa: $target (rollback)"
}

case "${1:-}" in
  --rollback) rollback ;;
  "") deploy ;;
  *) echo "uso: $0 [--rollback]" >&2; exit 2 ;;
esac
