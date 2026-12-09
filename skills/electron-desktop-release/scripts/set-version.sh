#!/usr/bin/env bash
# scripts/desktop/set-version.sh: grava a versão da tag (desktop-vX.Y.Z → X.Y.Z) no
# apps/desktop/package.json antes do build. É ela que vai no nome dos instaladores e nos
# latest*.yml do auto-update; o package.json no git pode ficar em 0.0.0.
# Uso: bash scripts/desktop/set-version.sh <X.Y.Z>
set -euo pipefail

VERSION="${1:-}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "versão inválida: \"$VERSION\"" >&2; exit 1; }
FILE="$(cd "$(dirname "$0")/../.." && pwd)/apps/desktop/package.json"
node -e '
  const [file, version] = process.argv.slice(1);
  const fs = require("fs");
  const p = JSON.parse(fs.readFileSync(file, "utf8"));
  p.version = version;
  fs.writeFileSync(file, JSON.stringify(p, null, 2) + "\n");
' "$FILE" "$VERSION"
echo "versão $VERSION"
