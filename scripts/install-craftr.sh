#!/usr/bin/env bash
set -euo pipefail

version=0.4.0-beta.5

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) target=linux-x64; expected=d7a3f3a91d43e59b24a4934f8a0f4640ae8939886261257f30772ce29692b739 ;;
  Linux-aarch64 | Linux-arm64) target=linux-arm64; expected=2b8c310697c48c3868b1f7389d0d37eb7ff7823724f6f87d0826fe8db55fa8af ;;
  Darwin-x86_64) target=darwin-x64; expected=77557fa495b3bc9fdf1b69bcf6fe2e7703eb3f7655d0d0e8eceea36b7c44551f ;;
  Darwin-arm64) target=darwin-arm64; expected=4246757b02eb35682f1954989f08b53a2bb0487d33f528820a2301824e26f008 ;;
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
