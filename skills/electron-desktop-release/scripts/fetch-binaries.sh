#!/usr/bin/env bash
# scripts/bin/fetch.sh: baixa a build pronta de um binário de terceiro para win32-x64 ou
# linux-x64, fixada em scripts/bin/manifest.json (SHA-256 do arquivo e de cada executável).
# Roda em Linux ou macOS: é assim que um runner Linux monta o instalador do Windows.
#
# Quem publica builds prontas costuma apagar as antigas. O arquivo baixado fica em
# $APP_VENDOR_CACHE (padrão .cache/vendor), com o hash no nome, e é reaproveitado sem rede:
# o build continua mesmo se o upstream sumir. Espelhe o arquivo num lugar seu também.
#
# Uso: bash scripts/bin/fetch.sh <win32-x64|linux-x64> [saída]
#      (saída padrão: apps/desktop/resources/bin/<plataforma>)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MANIFEST="$ROOT/scripts/bin/manifest.json"
KEY="${1:-}"
case "$KEY" in
  win32-x64 | linux-x64) ;;
  *) echo "uso: $0 <win32-x64|linux-x64> [saída]" >&2; exit 1 ;;
esac
OUT="${2:-$ROOT/apps/desktop/resources/bin/$KEY}"
CACHE="${APP_VENDOR_CACHE:-$ROOT/.cache/vendor}"

for tool in node curl tar; do command -v "$tool" >/dev/null || { echo "falta $tool no PATH" >&2; exit 1; }; done
field() { node -e 'let v=require(process.argv[1])[process.argv[2]];for(const k of process.argv.slice(3))v=v[k];process.stdout.write(typeof v==="object"?JSON.stringify(v):String(v))' "$MANIFEST" "$KEY" "$@"; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

url="$(field archive url)"
want="$(field archive sha256)"
archive="$CACHE/$want-$(basename "$url")"
mkdir -p "$CACHE"
if [ ! -f "$archive" ] || [ "$(sha256 "$archive")" != "$want" ]; then
  curl -fsSL --retry 3 -o "$archive.part" "$url"
  [ "$(sha256 "$archive.part")" = "$want" ] || { echo "SHA-256 errado do arquivo baixado: $url" >&2; rm -f "$archive.part"; exit 1; }
  mv "$archive.part" "$archive"
fi

x="$(mktemp -d)"
trap 'rm -rf "$x"' EXIT
case "$archive" in
  *.zip) unzip -q "$archive" -d "$x" ;;
  *) tar -xf "$archive" -C "$x" ;;
esac
bin="$x/$(field archive binDir)"

mkdir -p "$OUT"
names="$(node -e 'console.log(Object.keys(require(process.argv[1])[process.argv[2]].binaries).join(" "))' "$MANIFEST" "$KEY")"
for name in $names; do
  [ "$(sha256 "$bin/$name")" = "$(field binaries "$name")" ] || { echo "SHA-256 errado de $name" >&2; exit 1; }
  cp "$bin/$name" "$OUT/$name"
  chmod +x "$OUT/$name"
done

# O desktop confere os binários contra este arquivo (verify-binaries.mjs)
node -e '
  const [manifest, key, out] = process.argv.slice(1);
  const m = require(manifest)[key];
  const data = { platform: key, version: m.version, source: m.archive.url, binaries: m.binaries };
  require("fs").writeFileSync(require("path").join(out, "manifest.json"), JSON.stringify(data, null, 2) + "\n");
' "$MANIFEST" "$KEY" "$OUT"
echo "ok: $OUT ($(field version), $KEY)"
