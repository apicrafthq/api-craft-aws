#!/usr/bin/env bash
set -euo pipefail

version=0.4.0-beta.1

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) target=linux-x64; expected=8828f8f260d86a04995f80e8561d144bad25d429d1f57000c52f8326d44c63ba ;;
  Linux-aarch64 | Linux-arm64) target=linux-arm64; expected=cbbd883040535c2b7dbc5be1409c2873b104d0f519f554c001507ec0f5e63057 ;;
  Darwin-x86_64) target=darwin-x64; expected=e18ad8a5b46c0253c278483042f58d8ca33060c7551831829a94d2446b1f30fe ;;
  Darwin-arm64) target=darwin-arm64; expected=b008387a8706b99e0bec67ee435d1031d212d161ac55435aed02dce87af3b0ef ;;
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
