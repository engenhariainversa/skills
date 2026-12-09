#!/usr/bin/env bash
# scripts/desktop/setup-mac-runner.sh: uma vez num Mac Apple Silicon. Instala o runner
# self-hosted do GitHub como LaunchAgent do usuário logado (roda na sessão gráfica: os e2e
# abrem janelas do Electron), com o label <app>-mac. Sem brew e sem sudo: ferramentas de build
# que faltarem (meson, ninja, pkg-config, cmake) vão para um venv do pip no .path do runner.
# Idempotente: registrado uma vez, os próximos runs só garantem o serviço e as ferramentas.
#
# Uso: REPO=<org>/<repo> bash scripts/desktop/setup-mac-runner.sh <nome> [label extra...]
# Precisa do gh logado com conta admin do repositório (token de registro). Deixe o login
# automático ligado, para o runner voltar sozinho depois de um reinício.
set -euo pipefail

REPO="${REPO:?defina REPO=<org>/<repo>}"
# Fixe versão e SHA-256 do tarball oficial (página de releases do actions/runner)
VERSION="${RUNNER_VERSION:?defina RUNNER_VERSION (ex.: 2.330.0)}"
SHA256="${RUNNER_SHA256:?defina RUNNER_SHA256 do actions-runner-osx-arm64-<versão>.tar.gz}"
LABEL="${RUNNER_LABEL:-<app>-mac}"
DIR="${RUNNER_DIR:-$HOME/actions-runner-$(basename "$REPO")}"
TOOLS="$DIR/_tools"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok() { printf '  ✓ %s\n' "$*"; }
die() { printf '\n\033[31mErro:\033[0m %s\n' "$*" >&2; exit 1; }

[[ $# -ge 1 && "$1" =~ ^[a-z0-9][a-z0-9-]*$ ]] || die "uso: $0 <nome-do-runner> [label extra...]"
NAME="$1"
shift
LABELS="$(IFS=,; echo "$LABEL${*:+,$*}")"

[[ "$(uname -s)-$(uname -m)" == Darwin-arm64 ]] || die "este script é para macOS Apple Silicon"
command -v gh >/dev/null || die "gh não encontrado"
gh auth status >/dev/null 2>&1 || die "o gh não está logado; rode: gh auth login"

say "1. Ferramentas do build"
xcode-select -p >/dev/null 2>&1 || die "faltam as Command Line Tools do Xcode: xcode-select --install"
missing=()
for tool in meson ninja pkg-config cmake; do
  PATH="$TOOLS/bin:$PATH" command -v "$tool" >/dev/null || missing+=("$tool")
done
if ((${#missing[@]})); then
  python3 -m venv "$TOOLS"
  "$TOOLS/bin/pip" install -q --disable-pip-version-check meson ninja pkgconf cmake
  ok "instalados em $TOOLS: ${missing[*]}"
fi
ok "ferramentas e Xcode CLT"

say "2. Runner $VERSION em $DIR"
mkdir -p "$DIR"
cd "$DIR"
if [[ ! -x ./config.sh ]]; then
  tarball="actions-runner-osx-arm64-$VERSION.tar.gz"
  curl -fsSL -o "$tarball" "https://github.com/actions/runner/releases/download/v$VERSION/$tarball"
  echo "$SHA256  $tarball" | shasum -a 256 -c - >/dev/null || { rm -f "$tarball"; die "SHA-256 errado do runner baixado"; }
  tar -xzf "$tarball"
  rm -f "$tarball"
fi
ok "instalado"

say "3. Registro no GitHub"
if [[ -f .runner ]]; then
  ok "já registrado"
else
  token="$(gh api -X POST "repos/$REPO/actions/runners/registration-token" --jq .token 2>/dev/null)" ||
    die "não consegui o token de registro (a conta do gh precisa ser admin de $REPO)"
  ./config.sh --unattended --replace --url "https://github.com/$REPO" --token "$token" --name "$NAME" --labels "$LABELS" --work _work
  unset token
  ok "registrado como $NAME (labels: self-hosted, macOS, ARM64, $LABELS)"
fi
# Os jobs herdam o PATH do .path do runner: o venv vai na frente
if [[ -d "$TOOLS/bin" ]]; then
  path="$(cat .path 2>/dev/null || echo "$PATH")"
  [[ ":$path:" == *":$TOOLS/bin:"* ]] || echo "$TOOLS/bin:$path" >.path
fi

say "4. Serviço (LaunchAgent do usuário)"
if ./svc.sh status 2>/dev/null | grep -qi "not installed"; then ./svc.sh install; fi
./svc.sh stop >/dev/null 2>&1 || true
./svc.sh start >/dev/null 2>&1 || true

say "5. Conferindo no GitHub"
status=""
for _ in $(seq 1 30); do
  status="$(gh api "repos/$REPO/actions/runners" --jq ".runners[] | select(.name == \"$NAME\") | .status" 2>/dev/null || true)"
  [[ "$status" == online ]] && break
  sleep 2
done
[[ "$status" == online ]] || die "o runner $NAME não apareceu online (status: ${status:-ausente}); veja os logs em $DIR/_diag"
ok "$NAME online"
