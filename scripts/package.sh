#!/usr/bin/env bash
# Builds dist/pr-quality-reviewer-v<version>.zip with only the files the extension
# needs at runtime (no tests, no dev docs). Run from anywhere: ./scripts/package.sh
set -euo pipefail

cd "$(dirname "$0")/.."

command -v zip >/dev/null || { echo "Error: 'zip' is not installed." >&2; exit 1; }
command -v node >/dev/null || { echo "Error: 'node' is not installed." >&2; exit 1; }

VERSION=$(node -p "require('./manifest.json').version")
NAME="pr-quality-reviewer"
OUT="dist/${NAME}-v${VERSION}.zip"

echo "Running unit tests..."
node tests/unit.test.mjs

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/$NAME" dist

cp manifest.json popup.html popup.js options.html options.js report.html report.js README.md "$STAGE/$NAME/"
cp -R lib styles icons "$STAGE/$NAME/"
find "$STAGE" -name '.DS_Store' -delete

rm -f "$OUT"
(cd "$STAGE" && zip -qr "$OLDPWD/$OUT" "$NAME")

echo "Built $OUT"
unzip -l "$OUT" | tail -n +4 | awk '{print $4}' | sed '/^$/d'
