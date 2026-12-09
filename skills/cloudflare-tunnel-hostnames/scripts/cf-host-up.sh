#!/usr/bin/env bash
# Põe um hostname novo no ar num túnel existente, de ponta a ponta, num comando só. Idempotente:
# cada passo confere antes de mudar e diz o que fez; rodar de novo não duplica nada.
#
#   1. .env do app (opcional): acrescenta variáveis ausentes e a origem nova em listas CSV
#      (ex.: CORS_ORIGINS), com backup antes da primeira mudança. Nunca imprime valor.
#   2. nginx do proxy: instala o vhost do repo (--vhost) ou acrescenta um server block
#      (--upstream), com backup, nginx -t e restauração se o teste falhar
#   3. ingress do túnel (cf-add-hostname.sh: backup da config antes do PUT)
#   4. CNAME proxied na zona certa (confere que o cert enxerga a zona antes do route dns)
#   5. Access: allowlist explícita ou copiada de outro host; ou --public, de propósito
#
# Rode ANTES do primeiro deploy que usa o host, para o build já sair com as URLs certas.
#
# Uso:
#   bash cf-host-up.sh --host app.<dominio> --tunnel <tunel> \
#     [--env-file /srv/<app>/.env --set APP_URL=https://app.<dominio> --append-csv CORS_ORIGINS=https://app.<dominio>] \
#     [--vhost deploy/nginx/<app>.conf | --upstream <container>:<porta> --proxy-conf <proxy>/nginx/conf.d/<app>.conf] \
#     (--access-emails a@x,b@y | --access-like <host-de-referencia> | --public) \
#     [--access-name "<app> staging"] [--preflight-bypass]
# Env: CLOUDFLARED_CERT (cert da zona), CF_ACCESS_TOKEN_FILE, PROXY_CONF_DIR, PROXY_CONTAINER.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"

HOST=""; TUNNEL=""; ENV_FILE=""; SETS=(); CSVS=(); VHOST=""; UPSTREAM=""; PROXY_CONF=""
EMAILS=""; LIKE=""; PUBLIC=0; ACCESS_NAME=""; PREFLIGHT=0
while [ $# -gt 0 ]; do
  case "$1" in
    --host) HOST="$2"; shift ;;
    --tunnel) TUNNEL="$2"; shift ;;
    --env-file) ENV_FILE="$2"; shift ;;
    --set) SETS+=("$2"); shift ;;
    --append-csv) CSVS+=("$2"); shift ;;
    --vhost) VHOST="$2"; shift ;;
    --upstream) UPSTREAM="$2"; shift ;;
    --proxy-conf) PROXY_CONF="$2"; shift ;;
    --access-emails) EMAILS="$2"; shift ;;
    --access-like) LIKE="$2"; shift ;;
    --access-name) ACCESS_NAME="$2"; shift ;;
    --public) PUBLIC=1 ;;
    --preflight-bypass) PREFLIGHT=1 ;;
    *) echo "opção desconhecida: $1" >&2; exit 2 ;;
  esac
  shift
done
[ -n "$HOST" ] && [ -n "$TUNNEL" ] || { echo "faltam --host e --tunnel" >&2; exit 2; }
[ "$PUBLIC" = 1 ] || [ -n "$EMAILS" ] || [ -n "$LIKE" ] || {
  echo "decida o Access: --access-emails, --access-like <host> ou --public (host aberto de propósito)" >&2; exit 2; }
[ -z "$UPSTREAM" ] || [ -n "$PROXY_CONF" ] || { echo "--upstream pede --proxy-conf" >&2; exit 2; }

CERT="${CLOUDFLARED_CERT:-$HOME/.cloudflared/cert.pem}"
export CLOUDFLARED_CERT="$CERT" TUNNEL_ORIGIN_CERT="$CERT"   # o cloudflared também lê esse cert
NGINX="${PROXY_CONTAINER:-proxy-nginx}"
CONF_DIR="${PROXY_CONF_DIR:-${PROXY_DIR:-$HOME/proxy}/nginx/conf.d}"
STAMP=$(date +%Y%m%d%H%M%S)
step() { printf '\n== %s\n' "$*"; }

# 1. .env ------------------------------------------------------------------------------------
if [ -n "$ENV_FILE" ]; then
  step "1. env ($ENV_FILE)"
  [ -w "$ENV_FILE" ] || { echo "sem acesso de escrita: $ENV_FILE" >&2; exit 1; }
  backed=0
  backup_env() { [ "$backed" = 1 ] || { cp -p "$ENV_FILE" "$ENV_FILE.bak-$STAMP"; echo "backup: $ENV_FILE.bak-$STAMP"; backed=1; }; }
  for kv in "${SETS[@]}"; do
    k=${kv%%=*}
    if grep -q "^$k=" "$ENV_FILE"; then echo "mantida: $k (já existe; não é reescrita)"
    else backup_env; printf '%s\n' "$kv" >> "$ENV_FILE"; echo "acrescentada: $k"; fi
  done
  for kv in "${CSVS[@]}"; do
    k=${kv%%=*}; v=${kv#*=}
    cur=$(sed -n "s/^$k=//p" "$ENV_FILE" | tail -n1)
    if ! grep -q "^$k=" "$ENV_FILE"; then
      # Sem a chave, o compose usa o padrão dele; gravar só a origem nova apagaria as outras.
      echo "$k não está em $ENV_FILE: acrescente à mão com TODAS as origens (o padrão do compose seria substituído)" >&2; exit 1
    elif printf '%s' "$cur" | tr ',' '\n' | sed 's/^ *//; s/ *$//' | grep -qxF "$v"; then
      echo "mantida: $k já contém a origem"
    else
      backup_env
      tmp=$(mktemp); awk -v k="$k" -v v="$v" 'BEGIN{FS=OFS="="} $1==k {sub(/[ ,]*$/, ""); $0 = $0 (index($0, "=") < length($0) ? "," : "") v} {print}' "$ENV_FILE" > "$tmp"
      cat "$tmp" > "$ENV_FILE"; rm -f "$tmp"
      echo "acrescentada a origem em $k"
    fi
  done
fi

# 2. nginx -----------------------------------------------------------------------------------
reload_or_restore() { # reload_or_restore <arquivo> <backup|"">
  if ! docker exec "$NGINX" nginx -t; then
    if [ -n "$2" ]; then cp -p "$2" "$1"; else rm -f "$1"; fi
    echo "nginx -t falhou: $1 restaurado" >&2; exit 1
  fi
  docker exec "$NGINX" nginx -s reload; echo "nginx recarregado"
}
if [ -n "$VHOST" ]; then
  step "2. nginx: vhost $VHOST"
  dest="$CONF_DIR/$(basename "$VHOST")"
  grep -qE "server_name[^;]*[[:space:]]$HOST[[:space:];]" "$VHOST" || { echo "$VHOST não tem server_name $HOST" >&2; exit 1; }
  if cmp -s "$VHOST" "$dest"; then echo "mantido: $dest igual ao do repo"
  else
    bk=""; [ -f "$dest" ] && { mkdir -p "$CONF_DIR/../conf-backups"; bk="$CONF_DIR/../conf-backups/$(basename "$dest").$STAMP"; cp -p "$dest" "$bk"; }
    cp "$VHOST" "$dest"; echo "instalado: $dest${bk:+ (backup: $bk)}"
    reload_or_restore "$dest" "$bk"
  fi
elif [ -n "$UPSTREAM" ]; then
  step "2. nginx: server block em $PROXY_CONF"
  if [ -f "$PROXY_CONF" ] && grep -qE "server_name[^;]*[[:space:]]$HOST[[:space:];]" "$PROXY_CONF"; then echo "mantido: server block de $HOST"
  else
    bk=""; [ -f "$PROXY_CONF" ] && { mkdir -p "$CONF_DIR/../conf-backups"; bk="$CONF_DIR/../conf-backups/$(basename "$PROXY_CONF").$STAMP"; cp -p "$PROXY_CONF" "$bk"; }
    var="upstream_$(printf '%s' "$HOST" | tr -c 'A-Za-z0-9\n' '_')"
    cat >> "$PROXY_CONF" <<NGINX

server {
    listen 80;
    server_name $HOST;
    resolver 127.0.0.11 valid=10s ipv6=off;
    set \$$var ${UPSTREAM%%:*};
    location / {
        proxy_pass http://\$$var:${UPSTREAM##*:};
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$http_cf_connecting_ip;
        proxy_set_header X-Forwarded-For   \$http_cf_connecting_ip;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Upgrade           \$http_upgrade;
        proxy_set_header Connection        \$connection_upgrade;
        proxy_read_timeout 300s;
    }
}
NGINX
    echo "acrescentado: server block de $HOST -> $UPSTREAM"
    reload_or_restore "$PROXY_CONF" "$bk"
  fi
else
  step "2. nginx: pulado (sem --vhost nem --upstream; o deploy do app instala o vhost)"
fi

# 3. ingress ---------------------------------------------------------------------------------
step "3. ingress do túnel $TUNNEL"
bash "$HERE/cf-add-hostname.sh" "$TUNNEL" "$HOST"

# 4. DNS -------------------------------------------------------------------------------------
step "4. DNS ($HOST)"
# O cert decide a zona: com o cert de outra zona, o route dns cria <host>.<outra-zona> sem errar.
zone=$(bash "$HERE/cf-zones.sh" | awk 'NR > 2 {print $1}' | while read -r z; do
  case "$HOST" in "$z"|*."$z") echo "${#z} $z" ;; esac; done | sort -rn | head -n1 | cut -d' ' -f2)
[ -n "$zone" ] || { echo "o cert $CERT não enxerga a zona de $HOST: veja 'Armadilha principal' no SKILL.md" >&2; exit 1; }
if [ -n "$(dig +short "$HOST" @1.1.1.1)" ]; then echo "mantido: $HOST já resolve (zona $zone)"
else cloudflared tunnel --origincert "$CERT" route dns "$TUNNEL" "$HOST"; fi

# 5. Access ----------------------------------------------------------------------------------
if [ "$PUBLIC" = 1 ]; then
  step "5. Access: nenhum (--public)"
else
  step "5. Access"
  if [ -n "$LIKE" ]; then
    mapfile -t list < <(python3 - "${CF_ACCESS_TOKEN_FILE:-$HOME/.cloudflare/access-token}" "$CERT" "$LIKE" <<'PY'
import base64, json, re, sys, urllib.request
token = open(sys.argv[1]).read().strip()
block = re.search(r"-----BEGIN ARGO TUNNEL TOKEN-----(.*?)-----END ARGO TUNNEL TOKEN-----", open(sys.argv[2]).read(), re.S).group(1)
account = json.loads(base64.b64decode(block.replace("\n", "")))["accountID"]
base = f"https://api.cloudflare.com/client/v4/accounts/{account}/access"
def get(path):
    req = urllib.request.Request(base + path, headers={"Authorization": f"Bearer {token}"})
    return json.load(urllib.request.urlopen(req, timeout=20))["result"] or []
app = next((a for a in get("/apps") if a.get("domain") == sys.argv[3]), None)
for policy in (get(f"/apps/{app['id']}/policies") if app else []):
    for rule in policy.get("include", []):
        email = (rule.get("email") or {}).get("email")
        if email:
            print(email)
PY
)
    [ "${#list[@]}" -gt 0 ] || { echo "$LIKE não tem allowlist de e-mails: não publico $HOST sem Access" >&2; exit 1; }
  else
    IFS=',' read -r -a list <<< "$EMAILS"
  fi
  PREFLIGHT_BYPASS=$PREFLIGHT bash "$HERE/cf-access-allowlist.sh" "$HOST" "${ACCESS_NAME:-$HOST}" "${list[@]}" | sed 's/^  - .*/  - (e-mail)/'
fi

step "pronto"
echo "Validar: curl -s -o /dev/null -w '%{http_code}\\n' https://$HOST/   (000 nos primeiros 30-60 s = propagação; Access = 302)"
