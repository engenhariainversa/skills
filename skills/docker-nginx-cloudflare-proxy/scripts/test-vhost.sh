#!/usr/bin/env bash
# Testa um vhost num nginx DE VERDADE (mesma imagem do proxy), com os containers dos apps trocados
# por um stub que responde "stub:<porta>" sob todos os nomes que o vhost usa. Pega na CI o que
# o `nginx -t` da produção só pegaria no deploy: sintaxe, map duplicado, redirect errado, host
# que não chega no app.
#
# Uso (CI, job `images`, ou na mão):
#   bash deploy/nginx/test-vhost.sh deploy/nginx/<app>.conf [deploy/nginx/cases.tsv]
#
# cases.tsv: uma verificação por linha, separada por TAB; `#` comenta.
#   <código>  <host>  <caminho>  [<Location esperado>]  [<User-Agent>]
#   200       app.<dominio>   /            # 200 = chegou no stub
#   301       www.<dominio>   /x           https://<dominio>/x
# Sem cases.tsv: nginx -t e cada server_name em "/" sem 5xx.
#
# Env: NGINX_IMAGE (padrão nginx:1.27-alpine), TEST_ID (padrão $$), TEST_NETWORK (rede existente,
#      ex.: a do job; sem ela cria e remove uma), SNIPPETS_DIR (montado em /etc/nginx/snippets),
#      MAPS_CONF (arquivo com os map http-level; sem ele, o map $connection_upgrade é gerado).
# Só cria e remove os próprios containers (prefixo test-vhost-<id>).
set -euo pipefail
CONF="${1:?uso: test-vhost.sh <vhost.conf> [cases.tsv]}"
CASES="${2:-}"
IMAGE="${NGINX_IMAGE:-nginx:1.27-alpine}"
ID="${TEST_ID:-$$}"
NET="${TEST_NETWORK:-}"
STUB="test-vhost-stub-$ID"
PROXY="test-vhost-nginx-$ID"
W=$(mktemp -d)
own_net=0

cleanup() {
  docker rm -f "$PROXY" "$STUB" > /dev/null 2>&1 || true
  [ "$own_net" = 1 ] && docker network rm "$NET" > /dev/null 2>&1 || true
  rm -rf "$W"
}
trap cleanup EXIT

if [ -z "$NET" ]; then NET="test-vhost-$ID"; docker network create "$NET" > /dev/null; own_net=1; fi

# Nomes dos upstreams: `set $var <container>;` e `proxy_pass http://<container>:<porta>`.
grep -vE '^[[:space:]]*#' "$CONF" > "$W/conf"
names=$( { grep -oE 'set[[:space:]]+\$[A-Za-z0-9_]+[[:space:]]+[A-Za-z0-9._-]+;' "$W/conf" | awk '{print $3}' | tr -d ';' || true
           grep -oE 'proxy_pass[[:space:]]+https?://[A-Za-z][A-Za-z0-9._-]*' "$W/conf" | sed -E 's#.*://##' || true; } | sort -u)
ports=$( { grep -oE 'proxy_pass[[:space:]]+https?://[^;/]+:[0-9]+' "$W/conf" || true; } | grep -oE '[0-9]+$' | sort -u || true)
[ -n "$ports" ] || ports=80

for p in $ports; do
  printf 'server { listen %s; location / { default_type text/plain; return 200 "stub:%s\\n"; } }\n' "$p" "$p"
done > "$W/stub.conf"
aliases=(); for n in $names; do aliases+=(--network-alias "$n"); done
docker create --name "$STUB" --network "$NET" "${aliases[@]}" "$IMAGE" > /dev/null
docker cp "$W/stub.conf" "$STUB:/etc/nginx/conf.d/default.conf"
docker start "$STUB" > /dev/null

# O map $connection_upgrade é http-level e existe uma vez por servidor (00-maps.conf no proxy).
if [ -n "${MAPS_CONF:-}" ]; then cp "$MAPS_CONF" "$W/00-maps.conf"
elif grep -q '\$connection_upgrade' "$W/conf" && ! grep -qE 'map[[:space:]]+\$http_upgrade' "$W/conf"; then
  printf 'map $http_upgrade $connection_upgrade {\n    default upgrade;\n    %s close;\n}\n' "''" > "$W/00-maps.conf"
fi

docker create --name "$PROXY" --network "$NET" -p 127.0.0.1::80 "$IMAGE" > /dev/null
docker cp "$CONF" "$PROXY:/etc/nginx/conf.d/$(basename "$CONF")"
[ -f "$W/00-maps.conf" ] && docker cp "$W/00-maps.conf" "$PROXY:/etc/nginx/conf.d/00-maps.conf"
[ -n "${SNIPPETS_DIR:-}" ] && docker cp "$SNIPPETS_DIR/." "$PROXY:/etc/nginx/snippets/"
docker start "$PROXY" > /dev/null
sleep 1
docker exec "$PROXY" nginx -t
BASE="http://$(docker port "$PROXY" 80/tcp | head -n1)"
for _ in $(seq 1 20); do curl -s -o /dev/null "$BASE/" && break; sleep 0.5; done

fails=0
check() { # check <código> <host> <caminho> [location] [ua]
  local want="$1" host="$2" path="$3" loc="${4:-}" ua="${5:-curl/8}" out code got_loc body
  out=$(curl -s -D - -o "$W/body" -H "Host: $host" -H 'X-Forwarded-Proto: https' -H 'CF-Connecting-IP: 203.0.113.7' -A "$ua" "$BASE$path")
  code=$(printf '%s' "$out" | head -n1 | awk '{print $2}')
  got_loc=$(printf '%s' "$out" | tr -d '\r' | awk 'tolower($1)=="location:" {print $2}')
  body=$(head -c 40 "$W/body" | tr -d '\n')
  if [ "$code" != "$want" ] || { [ -n "$loc" ] && [ "$got_loc" != "$loc" ]; } || { [ "$want" = 200 ] && [[ "$body" != stub:* ]]; }; then
    printf 'FALHA %s %s%s\n      esperado: %s %s\n      veio:     %s %s %s\n' "$host" "$path" "${5:+ ($ua)}" "$want" "$loc" "$code" "$got_loc" "$body"
    fails=$((fails + 1))
  else
    printf 'ok    %s %s -> %s %s\n' "$host" "$path" "$code" "$got_loc"
  fi
}

if [ -n "$CASES" ]; then
  while IFS=$'\t' read -r want host path loc ua; do
    [ -z "$want" ] || [[ "$want" == \#* ]] && continue
    check "$want" "$host" "$path" "$loc" "$ua"
  done < "$CASES"
else
  for host in $(grep -oE 'server_name[^;]+;' "$W/conf" | sed -E 's/server_name//; s/;//' | tr ' ' '\n' | grep -vE '^$|^_$|\*|^~'); do
    code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: $host" -H 'X-Forwarded-Proto: https' "$BASE/")
    case "$code" in 5??|000) echo "FALHA $host / -> $code"; fails=$((fails + 1)) ;; *) echo "ok    $host / -> $code" ;; esac
  done
fi

[ "$fails" = 0 ] || { echo "$fails verificação(ões) falharam"; exit 1; }
echo "vhost ok"
