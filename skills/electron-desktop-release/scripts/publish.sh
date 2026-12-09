#!/usr/bin/env bash
# scripts/desktop/publish.sh: publica uma versão do desktop na pasta servida pelo nginx de
# arquivos (job "publish" do desktop-release.yml, no runner do deploy). Tudo junto: só vira
# latest se Mac, Windows e Linux estiverem completos.
#
#   <pasta>/<versão>/            instaladores, latest*.yml, blockmaps, release.json e SHA256SUMS
#   <pasta>/latest -> <versão>   trocado de uma vez (symlink novo + mv -T)
#
# Mantém as últimas $KEEP versões (padrão 5), nunca a que está em latest.
# Idempotente: mesma versão com os mesmos arquivos não muda nada; com arquivos diferentes
# (outro build da mesma tag) recusa, para não trocar o que alguém já baixou.
#
# Uso: bash scripts/desktop/publish.sh <versão> <pasta com os artefatos>
#      bash scripts/desktop/publish.sh --check <mac|win-linux> <versão> <pasta>
#        (só confere os nomes; os jobs de build rodam isso logo depois do electron-builder)
set -euo pipefail

APP="<app>" # o mesmo slug do electron-builder.config.cjs
CHECK=""
if [[ "${1:-}" == --check ]]; then CHECK="${2:-}"; shift 2; fi
VERSION="${1:-}"
SRC="${2:-}"
KEEP="${KEEP:-5}"

die() { echo "::error::$*" >&2; exit 1; }
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "versão inválida: \"$VERSION\""
[[ -d "$SRC" ]] || die "pasta de artefatos não existe: $SRC"

# A lista de nomes mora aqui (e nas regex do desktop-updates.ts); os jobs de build conferem
mac=("$APP-$VERSION-mac-arm64.dmg" "$APP-$VERSION-mac-arm64.zip" "latest-mac.yml")
win_linux=(
  "$APP-$VERSION-win-x64-setup.exe" "latest.yml"
  "$APP-$VERSION-linux-amd64.deb" "$APP-$VERSION-linux-x86_64.AppImage" "latest-linux.yml"
)
case "$CHECK" in
  "") required=("${mac[@]}" "${win_linux[@]}") ;;
  mac) required=("${mac[@]}") ;;
  win-linux) required=("${win_linux[@]}") ;;
  *) die "--check espera mac ou win-linux, não \"$CHECK\"" ;;
esac
for f in "${required[@]}"; do
  [[ -f "$SRC/$f" ]] || die "falta $f (há: $(cd "$SRC" && ls -1 | tr '\n' ' ')): a versão só é publicada com Mac, Windows e Linux prontos"
done
for f in "${required[@]}"; do
  [[ "$f" == latest*.yml ]] || continue
  grep -qx "version: $VERSION" "$SRC/$f" || die "$f não é da versão $VERSION"
done
if [[ -n "$CHECK" ]]; then echo "nomes ok ($CHECK $VERSION): ${required[*]}"; exit 0; fi

DEST="${DESKTOP_FILES_HOST_DIR:?defina DESKTOP_FILES_HOST_DIR (pasta servida pelo nginx de arquivos)}"
[[ -d "$DEST" ]] || die "pasta de publicação não existe: $DEST"

# Só o que o feed e a página usam
mapfile -t files < <(cd "$SRC" && find . -maxdepth 1 -type f \( -name "$APP-$VERSION-*" -o -name 'latest*.yml' \) \
  \( -name '*.dmg' -o -name '*.zip' -o -name '*.exe' -o -name '*.deb' -o -name '*.AppImage' -o -name '*.blockmap' -o -name '*.yml' \) \
  -printf '%f\n' | sort)

# Monta numa pasta oculta (o nginx não serve ocultos) e só depois renomeia
staging="$(mktemp -d "$DEST/.staging-$VERSION-XXXXXX")"
trap 'rm -rf "$staging"' EXIT
for f in "${files[@]}"; do cp "$SRC/$f" "$staging/$f"; done
(cd "$staging" && sha256sum "${files[@]}" >SHA256SUMS)
# Lido pelo web (desktop-updates.ts)
node -e '
  const [out, version, commit, ...files] = process.argv.slice(1);
  const data = { version, publishedAt: new Date().toISOString(), commit: commit || null, files };
  require("fs").writeFileSync(out, JSON.stringify(data, null, 2) + "\n");
' "$staging/release.json" "$VERSION" "${GITHUB_SHA:-}" "${files[@]}"
chmod 755 "$staging"
chmod 644 "$staging"/*

if [[ -d "$DEST/$VERSION" ]]; then
  if cmp -s "$staging/SHA256SUMS" "$DEST/$VERSION/SHA256SUMS"; then
    echo "a versão $VERSION já está publicada com os mesmos arquivos"
  else
    die "a versão $VERSION já está publicada com outros arquivos; publique uma versão nova (ou apague $DEST/$VERSION se ela nunca foi ao ar)"
  fi
else
  mv "$staging" "$DEST/$VERSION"
  echo "gravada $DEST/$VERSION (${#files[@]} arquivos)"
fi

# latest: symlink novo + rename atômico, nunca um instante sem latest
ln -sfn "$VERSION" "$DEST/.latest.tmp"
mv -T "$DEST/.latest.tmp" "$DEST/latest"
echo "latest -> $VERSION"

# Mantém as últimas $KEEP versões
current="$(readlink "$DEST/latest")"
mapfile -t versions < <(cd "$DEST" && find . -maxdepth 1 -mindepth 1 -type d -regex './[0-9]+\.[0-9]+\.[0-9]+' -printf '%f\n' | sort -V)
excess=$(( ${#versions[@]} - KEEP ))
for v in "${versions[@]}"; do
  (( excess > 0 )) || break
  [[ "$v" == "$current" ]] && continue
  rm -rf "${DEST:?}/$v"
  echo "removida a versão antiga $v"
  excess=$(( excess - 1 ))
done
