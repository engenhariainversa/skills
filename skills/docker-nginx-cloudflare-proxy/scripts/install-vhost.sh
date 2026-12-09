#!/usr/bin/env bash
# Instala o vhost versionado no repo do app no nginx do proxy. Idempotente: só copia e recarrega
# se o arquivo mudou; testa antes do reload e volta o arquivo anterior se o teste falhar (os
# outros sites da máquina nunca ficam com uma config quebrada carregada).
#
#   cmp → backup → cp → nginx -t → (falhou: restaura e sai 1) → nginx -s reload
#
# Copie para deploy/install-vhost.sh no repo do app; o workflow de deploy chama:
#   bash deploy/install-vhost.sh deploy/nginx/<app>.conf
# Env:
#   PROXY_CONF_DIR   conf.d do proxy (padrão: ${PROXY_DIR:-$HOME/proxy}/nginx/conf.d)
#   PROXY_CONTAINER  container do nginx (padrão proxy-nginx)
#   VHOST_NAME       nome do arquivo instalado (padrão: o nome do arquivo de origem)
set -euo pipefail
SRC="${1:?uso: install-vhost.sh <vhost-do-repo.conf>}"
DIR="${PROXY_CONF_DIR:-${PROXY_DIR:-$HOME/proxy}/nginx/conf.d}"
NGINX="${PROXY_CONTAINER:-proxy-nginx}"
DEST="$DIR/${VHOST_NAME:-$(basename "$SRC")}"

[ -f "$SRC" ] || { echo "não existe: $SRC" >&2; exit 1; }
[ -d "$DIR" ] || { echo "conf.d do proxy não existe: $DIR" >&2; exit 1; }

if cmp -s "$SRC" "$DEST"; then
  echo "vhost sem mudança: $DEST"
  exit 0
fi

# $connection_upgrade vem de um `map` que só pode existir UMA vez no servidor (00-maps.conf).
MAP_RE='map[[:space:]]+\$http_upgrade[[:space:]]+\$connection_upgrade'
others=$(grep -lEs "$MAP_RE" "$DIR"/*.conf | grep -vx "$DEST" || true)
if grep -qE "$MAP_RE" "$SRC" && [ -n "$others" ]; then
  echo "o vhost define o map \$connection_upgrade, que já existe em: $others. Tire o map do vhost." >&2
  exit 1
fi
if grep -q '\$connection_upgrade' "$SRC" && ! grep -qE "$MAP_RE" "$SRC" && [ -z "$others" ]; then
  echo "o vhost usa \$connection_upgrade, mas nenhum arquivo de $DIR define o map: copie assets/proxy/nginx/conf.d/00-maps.conf" >&2
  exit 1
fi

# Backup fora do conf.d: o `include conf.d/*.conf` carregaria um .bak.conf.
BACKUP_DIR="${VHOST_BACKUP_DIR:-$DIR/../conf-backups}"
mkdir -p "$BACKUP_DIR"
backup=""
if [ -f "$DEST" ]; then
  backup="$BACKUP_DIR/$(basename "$DEST").$(date +%Y%m%d%H%M%S)"
  cp -p "$DEST" "$backup"
fi
cp "$SRC" "$DEST"

if ! docker exec "$NGINX" nginx -t; then
  if [ -n "$backup" ]; then cp -p "$backup" "$DEST"; else rm -f "$DEST"; fi
  echo "nginx -t falhou: $DEST restaurado, nada recarregado" >&2
  exit 1
fi
docker exec "$NGINX" nginx -s reload
echo "vhost atualizado e nginx recarregado: $DEST${backup:+ (backup: $backup)}"
