#!/usr/bin/env bash
set -euo pipefail

version=0.4.0-beta.0

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) target=linux-x64; expected=6daa8da2a7959ba30f1556567c5ae2374b822163cf4da653f25bb919dbf8fef2 ;;
  Linux-aarch64 | Linux-arm64) target=linux-arm64; expected=c3b526f04f7000fc948869b93a1b7fbea93e41322db3eae8ab8d93f568c32492 ;;
  Darwin-x86_64) target=darwin-x64; expected=29de01bcc4d30c11befe2c3e6614834fc65c57ced1a5cb910e70fdeb36414533 ;;
  Darwin-arm64) target=darwin-arm64; expected=d6413a4db0502e6ac5cf455e18b4271520104a8c2536607d5f5ab7c191ecf215 ;;
  *) echo "craftr has no build for $(uname -s) $(uname -m)" >&2; exit 1 ;;
esac

checksum() {
  if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

directory="$(cd "$(dirname "$0")/.." && pwd)/.cache"
binary="$directory/craftr"
mkdir -p "$directory"

if [ -x "$binary" ] && [ "$(checksum "$binary")" = "$expected" ]; then
  exit 0
fi

download="$(mktemp "$directory/craftr.XXXXXX")"
trap 'rm -f "$download"' EXIT
curl -fsSL --retry 3 -o "$download" "https://releases.api-craft.dev/beta/cli/v$version/craftr-$target"

actual="$(checksum "$download")"
if [ "$actual" != "$expected" ]; then
  echo "craftr download does not match its expected sha256 ($actual, expected $expected)" >&2
  exit 1
fi

chmod 755 "$download"
mv "$download" "$binary"
