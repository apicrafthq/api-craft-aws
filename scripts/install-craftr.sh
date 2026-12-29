#!/usr/bin/env bash
set -euo pipefail

version=0.4.0-beta.4

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) target=linux-x64; expected=8094264ef47bbcaa9a60239f5be8ad9519fe2da1e12b355978a65933774161be ;;
  Linux-aarch64 | Linux-arm64) target=linux-arm64; expected=f56571250124b386792292160e808567c19ce4b80c4d039ddc47b97f8d7abb07 ;;
  Darwin-x86_64) target=darwin-x64; expected=56f6d570752f848b26c0693f5b5c3efe5cb9744b531afb7f4d60ea77f85dd29b ;;
  Darwin-arm64) target=darwin-arm64; expected=6caf502ef483f01adfcbe71aa12501a43bdcd0ef2ea37f3057e06edff82f85e1 ;;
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
