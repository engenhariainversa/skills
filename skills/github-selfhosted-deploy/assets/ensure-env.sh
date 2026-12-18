#!/usr/bin/env bash
# Garante o .env de produção NO SERVIDOR, fora de qualquer checkout. Idempotente: roda em todo
# deploy, só acrescenta o que falta e nunca reescreve uma linha que já existe.
#
#   - primeira vez: cria o arquivo com umask 077 / chmod 600 e gera os segredos aqui (openssl)
#   - chave nova no código: entra na próxima execução (gerada, com padrão ou vazia)
#   - obrigatória vazia: erro com o NOME da variável; recomendada vazia: aviso. Nunca imprime valor.
#
# Os segredos nascem e ficam no servidor: não passam pelo GitHub, pelo repo nem pelo chat.
# Para trocar um valor, edite o arquivo no servidor e rode o workflow de novo (workflow_dispatch).
#
# Copie para deploy/ensure-env.sh no repo do app e ajuste as quatro listas abaixo.
# Uso: bash deploy/ensure-env.sh <caminho-do-.env>
set -euo pipefail
ENV_FILE="${1:?uso: ensure-env.sh <caminho-do-.env>}"

# Segredos gerados uma vez no servidor: NOME=comando. Use hex: entra em URL sem escape.
GENERATED=(
  "POSTGRES_PASSWORD=openssl rand -hex 24"
  "JWT_SECRET=openssl rand -hex 64"
  # Primeiro acesso (/setup do admin): token de uso único, lido no servidor depois do primeiro deploy.
  # Gerado aqui vale para todas as réplicas (blue-green); sem ele a API gera um por processo.
  "SETUP_TOKEN=openssl rand -hex 32"
  # "ENCRYPTION_KEY=openssl rand -base64 32"
)
# Valores não secretos com padrão (URLs públicas, nomes). Entram só se a chave não existe.
DEFAULTS=(
  "POSTGRES_USER=<app>"
  "POSTGRES_DB=<app>"
  "PUBLIC_URL=https://<dominio>"
  "TRUST_PROXY=1"
)
# Opcionais: entram vazias para o operador preencher no servidor. Vazio = recurso desligado.
OPTIONAL=(
  SMTP_HOST SMTP_USER SMTP_PASS
  STAFF_BOOTSTRAP_EMAILS   # quem pode ser o primeiro admin no /setup (vazio = qualquer e-mail com o token)
)
# Obrigatórias: o deploy para se estiverem ausentes ou vazias.
REQUIRED=(
  POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB JWT_SECRET PUBLIC_URL
)
# Recomendadas: vazias geram ::warning:: (o app sobe, mas algo fica desligado).
RECOMMENDED=(
  SMTP_HOST
)

umask 077
mkdir -p "$(dirname "$ENV_FILE")"
existed=0; [ -s "$ENV_FILE" ] && existed=1
if [ ! -e "$ENV_FILE" ]; then
  : > "$ENV_FILE"
  echo "criado: $ENV_FILE"
fi
chmod 600 "$ENV_FILE"

has() { grep -q "^$1=" "$ENV_FILE"; }
filled() { grep -Eq "^$1=.+" "$ENV_FILE"; }

backed_up=0
append() { # append NOME VALOR: backup uma vez por execução, depois acrescenta a linha
  if [ "$backed_up" = 0 ] && [ "$existed" = 1 ]; then
    cp -p "$ENV_FILE" "$ENV_FILE.bak-$(date +%Y%m%d%H%M%S)"
    backed_up=1
  fi
  printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"
}

for entry in "${GENERATED[@]}"; do
  name=${entry%%=*}; cmd=${entry#*=}
  has "$name" && continue
  append "$name" "$(bash -c "$cmd")"
  echo "gerado: $name"
done
for entry in "${DEFAULTS[@]}"; do
  name=${entry%%=*}
  has "$name" && continue
  append "$name" "${entry#*=}"
  echo "padrão: $name"
done
for name in "${OPTIONAL[@]}"; do
  has "$name" && continue
  append "$name" ""
  echo "::notice::$name entrou vazia em $ENV_FILE; preencha no servidor para ligar o recurso"
done

missing=0
for name in "${REQUIRED[@]}"; do
  filled "$name" || { echo "::error::$name ausente ou vazia em $ENV_FILE"; missing=1; }
done
for name in "${RECOMMENDED[@]}"; do
  filled "$name" || echo "::warning::$name vazia em $ENV_FILE"
done
[ "$missing" = 0 ] || exit 1

# Só nomes, nunca valores: é o que pode aparecer no log do Actions.
echo "chaves em $ENV_FILE: $(sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' "$ENV_FILE" | sort | tr '\n' ' ')"
