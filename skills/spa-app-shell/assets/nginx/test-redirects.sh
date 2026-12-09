#!/usr/bin/env bash
# Testa o redirecionamento desktop <-> m. num nginx DE VERDADE (mesma imagem do proxy), com os
# containers do app trocados por um stub que responde "stub:<porta>". Roda na CI (job que builda as
# imagens) e na mão:
#   bash deploy/nginx/test-redirects.sh
# Só cria e remove os próprios containers e a rede (prefixo test-mredir-<id>). Precisa de docker e curl.
#
# Ajuste as variáveis ao app (ou passe por ambiente). Os checks de caminho no fim da seção de cada
# host espelham os maps de path da conf: mudou o map, mude o check.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
CONF=${CONF:-$ROOT/deploy/nginx/<app>.conf}
APP_HOST=${APP_HOST:-app.<dominio>}
M_HOST=${M_HOST:-m.<dominio>}
COOKIE=${COOKIE:-<app>_version}
APP_PORT=${APP_PORT:-3000}      # porta do container web no proxy_pass
M_PORT=${M_PORT:-8080}          # porta do container mobile-web no proxy_pass
NGINX_IMAGE=${NGINX_IMAGE:-nginx:1.27-alpine}
ID=${TEST_ID:-$$}
NET="test-mredir-$ID"
STUB="test-mredir-stub-$ID"
PROXY="test-mredir-proxy-$ID"
BODY=$(mktemp)

cleanup() {
  docker rm -f "$PROXY" "$STUB" > /dev/null 2>&1 || true
  docker network rm "$NET" > /dev/null 2>&1 || true
  rm -f "$BODY"
}
trap cleanup EXIT

docker network create "$NET" > /dev/null

# Stub: atende todas as portas de proxy_pass da conf, sob todos os nomes de container de `set $upstream_...`.
ports=$(grep -oE 'proxy_pass http://\$[A-Za-z0-9_]+:[0-9]+' "$CONF" | sed -E 's/.*:([0-9]+)$/\1/' | sort -u)
names=$(grep -oE 'set \$upstream_[A-Za-z0-9_]+ +[^;]+;' "$CONF" | awk '{print $3}' | tr -d ';' | sort -u)
stub_conf=$(mktemp)
for port in $ports; do
  printf 'server { listen %s; location / { default_type text/plain; return 200 "stub:%s\\n"; } }\n' "$port" "$port"
done > "$stub_conf"
aliases=()
for name in $names; do aliases+=(--network-alias "$name"); done
docker create --name "$STUB" --network "$NET" "${aliases[@]}" "$NGINX_IMAGE" > /dev/null
docker cp "$stub_conf" "$STUB:/etc/nginx/conf.d/default.conf"
rm -f "$stub_conf"
docker start "$STUB" > /dev/null

# Proxy: a conf do repo como o deploy instala, mais o map de $connection_upgrade que o proxy já tem.
maps=$(mktemp)
printf 'map $http_upgrade $connection_upgrade { default upgrade; "" close; }\n' > "$maps"
docker create --name "$PROXY" --network "$NET" -p 127.0.0.1::80 "$NGINX_IMAGE" > /dev/null
docker cp "$maps" "$PROXY:/etc/nginx/conf.d/00-maps.conf"
docker cp "$CONF" "$PROXY:/etc/nginx/conf.d/app.conf"
rm -f "$maps"
docker start "$PROXY" > /dev/null
docker exec "$PROXY" nginx -t 2>&1 | tail -n 1
BASE="http://$(docker port "$PROXY" 80/tcp | head -n 1)"
for _ in $(seq 1 20); do curl -s -o /dev/null "$BASE/" && break; sleep 0.5; done

IPHONE='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
ANDROID='Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
IPAD='Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
DESKTOP='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

fails=0
LAST_HEADERS=""
# check <descrição> <esperado: "200 stub:<porta>" | "30x <location>"> <host> <ua> <path> [args extras do curl...]
check() {
  local desc=$1 want=$2 host=$3 ua=$4 path=$5
  shift 5
  local out code loc got
  out=$(curl -s -D - -o "$BODY" -H "Host: $host" -H "X-Forwarded-Proto: ${PROTO:-https}" -A "$ua" "$@" "$BASE$path")
  code=$(printf '%s' "$out" | head -n 1 | awk '{print $2}')
  loc=$(printf '%s' "$out" | tr -d '\r' | awk 'tolower($1)=="location:" {print $2}')
  if [ "$code" = "200" ]; then got="200 $(tr -d '\n' < "$BODY")"; else got="$code $loc"; fi
  if [ "$got" = "$want" ]; then
    printf 'ok   %s\n' "$desc"
  else
    printf 'FAIL %s\n     want: %s\n     got:  %s\n' "$desc" "$want" "$got"
    fails=$((fails + 1))
  fi
  LAST_HEADERS=$out
}
has_header() { # has_header <regex de cabeçalho> <descrição>
  if printf '%s' "$LAST_HEADERS" | tr -d '\r' | grep -qiE "$1"; then
    printf 'ok   %s\n' "$2"
  else
    printf 'FAIL %s (sem cabeçalho /%s/)\n' "$2" "$1"
    fails=$((fails + 1))
  fi
}
no_header() {
  if printf '%s' "$LAST_HEADERS" | tr -d '\r' | grep -qiE "$1"; then
    printf 'FAIL %s (cabeçalho /%s/ presente)\n' "$2" "$1"
    fails=$((fails + 1))
  else
    printf 'ok   %s\n' "$2"
  fi
}

APP="200 stub:$APP_PORT"
M="200 stub:$M_PORT"

echo "== $APP_HOST (desktop)"
check 'desktop fica no app' "$APP" "$APP_HOST" "$DESKTOP" /
has_header '^vary: .*sec-ch-ua-mobile' 'página manda Vary com UA/CH/cookie'
has_header '^accept-ch: sec-ch-ua-mobile' 'página manda Accept-CH'
check 'iPhone vai para o m.' "302 https://$M_HOST/" "$APP_HOST" "$IPHONE" /
check 'Android celular vai para o m.' "302 https://$M_HOST/" "$APP_HOST" "$ANDROID" /
check 'iPad conta como desktop' "$APP" "$APP_HOST" "$IPAD" /
check 'client hint ?1 manda para o m. mesmo com UA de desktop' "302 https://$M_HOST/" "$APP_HOST" "$DESKTOP" / -H 'Sec-CH-UA-Mobile: ?1'
check 'client hint ?0 segura no app mesmo com UA de celular' "$APP" "$APP_HOST" "$ANDROID" / -H 'Sec-CH-UA-Mobile: ?0'
check 'sem equivalente vai para a raiz do m., query mantida' "302 https://$M_HOST/?utm_source=x" "$APP_HOST" "$IPHONE" '/relatorios?utm_source=x'
check 'POST nunca redireciona' "$APP" "$APP_HOST" "$IPHONE" / -X POST
check 'asset do Next nunca redireciona' "$APP" "$APP_HOST" "$IPHONE" /_next/static/chunks/main.js
no_header '^vary: .*user-agent' 'asset não ganha Vary de UA'
check 'API nunca redireciona' "$APP" "$APP_HOST" "$IPHONE" /api/sessao
check 'callback de auth nunca redireciona' "$APP" "$APP_HOST" "$IPHONE" '/auth/callback?code=x'
check 'health nunca redireciona' "$APP" "$APP_HOST" "$IPHONE" /health
check 'link de e-mail fica no app' "$APP" "$APP_HOST" "$IPHONE" '/redefinir-senha?token=t'
check 'arquivo nunca redireciona' "$APP" "$APP_HOST" "$IPHONE" /favicon.ico
check '?versao=desktop segura o celular no app' "$APP" "$APP_HOST" "$IPHONE" '/?versao=desktop'
has_header "^set-cookie: $COOKIE=desktop;" '?versao=desktop grava o cookie'
check 'cookie desktop segura o celular no app' "$APP" "$APP_HOST" "$IPHONE" / -H "Cookie: $COOKIE=desktop"
check '?versao vence o cookie' "302 https://$M_HOST/?versao=mobile" "$APP_HOST" "$DESKTOP" '/?versao=mobile' -H "Cookie: $COOKIE=desktop"
has_header "^set-cookie: $COOKIE=mobile;" '?versao=mobile grava o cookie também no 302'
check 'cookie mobile leva o desktop ao m. com o parâmetro' "302 https://$M_HOST/?versao=mobile&" "$APP_HOST" "$DESKTOP" / -H "Cookie: $COOKIE=mobile"
check 'cookie vence o client hint' "$APP" "$APP_HOST" "$DESKTOP" / -H 'Sec-CH-UA-Mobile: ?1' -H "Cookie: $COOKIE=desktop"
PROTO=http check 'http puro vai para https antes de tudo' "301 https://$APP_HOST/" "$APP_HOST" "$IPHONE" /
# Caminhos: espelham os maps de path da conf.
check 'lista mapeada' "302 https://$M_HOST/items" "$APP_HOST" "$IPHONE" /itens
check 'detalhe mapeado' "302 https://$M_HOST/items/abc" "$APP_HOST" "$IPHONE" /itens/abc

echo "== $M_HOST (celular)"
check 'celular fica no m.' "$M" "$M_HOST" "$IPHONE" /
check 'desktop vai para o app' "302 https://$APP_HOST/" "$M_HOST" "$DESKTOP" /
check 'iPad vai para o app' "302 https://$APP_HOST/" "$M_HOST" "$IPAD" /
check 'rota sem equivalente vai para a raiz do app, query mantida' "302 https://$APP_HOST/?x=1" "$M_HOST" "$DESKTOP" '/notificacoes?x=1'
check 'bundle do SPA nunca redireciona' "$M" "$M_HOST" "$DESKTOP" /_expo/static/js/web/index-abc.js
check 'health do m. nunca redireciona' "$M" "$M_HOST" "$DESKTOP" /health
check 'HEAD também redireciona' "302 https://$APP_HOST/" "$M_HOST" "$DESKTOP" / -I
check '?versao=mobile segura o desktop no m. (escape)' "$M" "$M_HOST" "$DESKTOP" '/?versao=mobile'
has_header "^set-cookie: $COOKIE=mobile;" '?versao=mobile grava o cookie no m.'
check 'cookie mobile segura o desktop no m.' "$M" "$M_HOST" "$DESKTOP" / -H "Cookie: $COOKIE=mobile"
check '?versao=desktop leva o celular ao app com o parâmetro' "302 https://$APP_HOST/?versao=desktop" "$M_HOST" "$IPHONE" '/?versao=desktop'
check 'cookie desktop leva o celular ao app com o parâmetro' "302 https://$APP_HOST/?versao=desktop&" "$M_HOST" "$IPHONE" / -H "Cookie: $COOKIE=desktop"
check 'detalhe mapeado de volta' "302 https://$APP_HOST/itens/abc" "$M_HOST" "$DESKTOP" /items/abc

echo "== sem laço"
check 'celular chega ao app pelo parâmetro propagado' "$APP" "$APP_HOST" "$IPHONE" '/?versao=desktop&'
check 'desktop chega ao m. pelo parâmetro propagado' "$M" "$M_HOST" "$DESKTOP" '/items?versao=mobile&'

if [ "$fails" -gt 0 ]; then echo "$fails check(s) falharam"; exit 1; fi
echo "todos os checks do proxy passaram"
