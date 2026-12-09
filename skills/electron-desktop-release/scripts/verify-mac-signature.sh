#!/usr/bin/env bash
# scripts/desktop/verify-mac-signature.sh: confere que o app do macOS saiu assinado (ao menos
# ad-hoc) no .app, no .zip e dentro do .dmg. Um app arm64 sem assinatura válida o macOS chama
# de "danificado". Roda nos jobs do Mac (CI e release), depois do electron-builder.
#
# Uso: bash scripts/desktop/verify-mac-signature.sh <pasta dist do electron-builder>
# REQUIRED_PLIST_KEYS="NSMicrophoneUsageDescription NSCameraUsageDescription" confere também
# os textos de permissão (sem eles o macOS encerra o app ao pedir o recurso).
set -euo pipefail

DIST="${1:?uso: verify-mac-signature.sh <pasta dist>}"
die() { echo "::error::$*" >&2; exit 1; }

check_app() {
  local app="$1" where="$2" info key
  [[ -d "$app" ]] || die "não achei o app em $where ($app)"
  codesign --verify --deep --strict --verbose=2 "$app" 2>&1 || die "assinatura inválida ou ausente em $where: $app"
  info="$(codesign -dv "$app" 2>&1)"
  grep -qE '^Signature=adhoc|^Authority=' <<<"$info" || die "$where não tem assinatura (nem ad-hoc): $app"
  echo "ok $where: $(grep -E '^(Signature|Authority|TeamIdentifier)=' <<<"$info" | head -2 | tr '\n' ' ')"
  for key in ${REQUIRED_PLIST_KEYS:-}; do
    /usr/libexec/PlistBuddy -c "Print :$key" "$app/Contents/Info.plist" >/dev/null 2>&1 || die "$where sem $key no Info.plist: $app"
  done
  # Sem Developer ID o Gatekeeper recusa (aviso de desenvolvedor não identificado): só informa
  spctl --assess --type execute --verbose=2 "$app" 2>&1 | sed 's/^/  spctl: /' || true
}

tmp="$(mktemp -d)"
mnt=""
cleanup() { [[ -n "$mnt" ]] && hdiutil detach -quiet "$mnt" || true; rm -rf "$tmp"; }
trap cleanup EXIT

shopt -s nullglob
apps=("$DIST"/mac*/*.app)
(( ${#apps[@]} )) || die "nenhum .app em $DIST/mac*/"
for app in "${apps[@]}"; do check_app "$app" "pasta"; done

for zip in "$DIST"/*.zip; do
  mkdir -p "$tmp/zip"
  ditto -x -k "$zip" "$tmp/zip"
  found=("$tmp"/zip/*.app)
  (( ${#found[@]} )) || die "nenhum .app dentro de $zip"
  for app in "${found[@]}"; do check_app "$app" "$(basename "$zip")"; done
  rm -rf "$tmp/zip"
done

for dmg in "$DIST"/*.dmg; do
  mnt="$tmp/dmg"
  mkdir -p "$mnt"
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$mnt" "$dmg"
  found=("$mnt"/*.app)
  (( ${#found[@]} )) || die "nenhum .app dentro de $dmg"
  for app in "${found[@]}"; do check_app "$app" "$(basename "$dmg")"; done
  hdiutil detach -quiet "$mnt"
  mnt=""
done
