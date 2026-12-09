#!/usr/bin/env bash
# Registra o runner uma vez (com RUNNER_TOKEN) e guarda as credenciais no volume /runner-state;
# nos starts seguintes só copia de volta e roda. Sem token e sem estado, para com mensagem.
set -euo pipefail

STATE=/runner-state
FILES=(.runner .credentials .credentials_rsaparams)
cd /home/runner

if [[ -f "$STATE/.runner" ]]; then
  for f in "${FILES[@]}"; do cp "$STATE/$f" "./$f"; done
else
  [[ -n "${RUNNER_TOKEN:-}" ]] || { echo "runner não registrado e sem RUNNER_TOKEN" >&2; exit 1; }
  ./config.sh --unattended --replace \
    --url "https://github.com/${RUNNER_REPO:?}" \
    --token "$RUNNER_TOKEN" \
    --name "${RUNNER_NAME:?}" \
    --labels "${RUNNER_LABELS:?}" \
    --work /home/runner/_work
  for f in "${FILES[@]}"; do cp "./$f" "$STATE/$f"; done
  chmod 600 "$STATE"/.credentials*
fi
unset RUNNER_TOKEN

# Só aceita job depois que o Docker isolado responde.
for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 1; done
docker info >/dev/null 2>&1 || { echo "o Docker da CI (dind) não respondeu" >&2; exit 1; }

exec ./run.sh
