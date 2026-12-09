#!/usr/bin/env bash
# scripts/desktop/release.sh: lança uma versão do desktop criando e enviando a tag
# desktop-vX.Y.Z na main. A tag dispara o workflow "Desktop release" (desktop-release.yml).
# Rodar este script é a autorização da release.
#
# Pré-checagens: versão X.Y.Z; gh logado; main local igual à origin/main; runners da release
# online (avisa e pergunta); notas de versão com esta versão (obrigatório); tag nova ou já na
# main atual. Pode rodar de novo com a mesma versão: se a tag já está no GitHub, só mostra o run.
# Usa um clone só dele (padrão ~/.cache/<app>-release), sem mexer em nenhum checkout de trabalho.
#
# Uso: REPO=<org>/<repo> bash scripts/desktop/release.sh <X.Y.Z>
set -euo pipefail

VERSION="${1:-}"
REPO="${REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)}"
WORKFLOW="desktop-release.yml"
CLONE="${RELEASE_CLONE:-$HOME/.cache/$(basename "${REPO:-app}")-release}"
# Labels que o desktop-release.yml pede
RUNNER_LABELS=(${RUNNER_LABELS:-<app>-mac <app>-ci})
RELEASE_NOTES="${RELEASE_NOTES:-apps/web/src/content/release-notes.ts}"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok() { printf '  ✓ %s\n' "$*"; }
die() { printf '\n\033[31mErro:\033[0m %s\n' "$*" >&2; exit 1; }

[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "versão inválida: \"$VERSION\" (use X.Y.Z, por exemplo 0.2.0)."
TAG="desktop-v$VERSION"
command -v git >/dev/null || die "git não encontrado."
command -v gh >/dev/null || die "gh (GitHub CLI) não encontrado."
gh auth status >/dev/null 2>&1 || die "o gh não está logado; rode: gh auth login"
[[ -n "$REPO" ]] || die "não descobri o repositório; rode com REPO=<org>/<repo>."

say "1. Atualizando a main de $REPO"
if [[ ! -d "$CLONE/.git" ]]; then
  git clone -q --branch main "https://github.com/$REPO.git" "$CLONE"
  ok "clone criado em $CLONE"
fi
git -C "$CLONE" fetch -q --prune --prune-tags --tags origin
git -C "$CLONE" checkout -q main
git -C "$CLONE" merge -q --ff-only origin/main || die "a main de $CLONE divergiu da origin/main; apague $CLONE e rode de novo."
local_main="$(git -C "$CLONE" rev-parse main)"
remote_main="$(git -C "$CLONE" ls-remote origin refs/heads/main | cut -f1)"
[[ -n "$remote_main" ]] || die "não consegui ler a main no GitHub."
[[ "$local_main" == "$remote_main" ]] || die "a main local ($local_main) não está igual à origin/main ($remote_main); rode de novo."
ok "main local igual à origin/main: $(git -C "$CLONE" log --oneline -1 main)"
git -C "$CLONE" cat-file -e "main:.github/workflows/$WORKFLOW" 2>/dev/null || die "a main não tem .github/workflows/$WORKFLOW."

say "2. Notas de versão"
git -C "$CLONE" show "main:$RELEASE_NOTES" 2>/dev/null | grep -qF "version: \"$VERSION\"" ||
  die "a versão $VERSION não está em $RELEASE_NOTES. Escreva as notas (git log desktop-v<anterior>..main), faça o merge e rode de novo."
ok "$RELEASE_NOTES tem a $VERSION"

say "3. Runners"
offline=()
for label in "${RUNNER_LABELS[@]}"; do
  online="$(gh api "repos/$REPO/actions/runners" --jq "[.runners[] | select(.status == \"online\" and any(.labels[]; .name == \"$label\")) | .name] | join(\", \")" 2>/dev/null || true)"
  if [[ -n "$online" ]]; then ok "$label online ($online)"; else offline+=("$label"); fi
done
if ((${#offline[@]})); then
  echo "  ! sem runner online: ${offline[*]}"
  echo "    Os jobs ficam na fila (até 24 h) e nada é publicado até ele voltar."
  read -r -p "  Continuar mesmo assim? [s/N] " answer
  [[ "$answer" =~ ^[sSyY]$ ]] || die "cancelado; nada foi enviado."
fi

say "4. Tag $TAG"
# Commit para onde a tag aponta no GitHub (a linha ^{} é o commit de uma tag anotada)
remote_tag="$(git -C "$CLONE" ls-remote --tags origin "refs/tags/$TAG" "refs/tags/$TAG^{}" | sort -k2 | tail -n 1 | cut -f1)"
if [[ -n "$remote_tag" ]]; then
  [[ "$remote_tag" == "$local_main" ]] || die "a tag $TAG já existe em outro commit ($remote_tag). Use outra versão."
  ok "a tag $TAG já está no GitHub, na main atual; nada a enviar"
else
  if git -C "$CLONE" rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
    [[ "$(git -C "$CLONE" rev-parse "$TAG^{commit}")" == "$local_main" ]] ||
      die "existe uma tag $TAG local em outro commit; apague com: git -C $CLONE tag -d $TAG"
  fi
  echo "  Vai publicar a versão $VERSION do desktop a partir de:"
  echo "    $(git -C "$CLONE" log --oneline -1 main)"
  read -r -p "  Criar e enviar a tag $TAG? [s/N] " answer
  [[ "$answer" =~ ^[sSyY]$ ]] || die "cancelado; nada foi enviado."
  git -C "$CLONE" rev-parse -q --verify "refs/tags/$TAG" >/dev/null || git -C "$CLONE" tag -a "$TAG" -m "Desktop $VERSION" main
  git -C "$CLONE" push -q origin "refs/tags/$TAG"
  ok "tag $TAG enviada"
fi

say "5. Workflow"
run_url=""
for _ in $(seq 1 20); do
  run_url="$(gh run list --repo "$REPO" --workflow "$WORKFLOW" --branch "$TAG" --limit 1 --json url --jq '.[0].url // empty' 2>/dev/null || true)"
  [[ -n "$run_url" ]] && break
  sleep 3
done
if [[ -n "$run_url" ]]; then
  ok "execução: $run_url"
  echo "  Acompanhar: gh run watch --repo $REPO $(basename "$run_url")"
else
  echo "  A execução ainda não apareceu. Veja em: https://github.com/$REPO/actions/workflows/$WORKFLOW"
fi
