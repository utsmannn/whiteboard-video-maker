#!/bin/sh
# Installs the whiteboard binary this skill was written for. It downloads the release pinned
# below from GitHub and installs nothing unless the file matches the SHA-256 pinned below.
# Usage: sh install-whiteboard.sh [--bin-dir DIR] [--no-setup]
#   --bin-dir DIR  where the binary goes (default: ~/.local/bin)
#   --no-setup     skip `whiteboard setup` (unpacking the renderer, downloading Chrome headless shell)
set -eu

VERSION="v0.1.1"
SHA256="44264b88a12ff41a7dd77dd962ee3c6772d330e2153a5b4a90000529bf5c4913"
RELEASES="https://github.com/utsmannn/whiteboard-video-maker/releases/download"

BIN_DIR="$HOME/.local/bin"
SETUP=1
while [ $# -gt 0 ]; do
  case "$1" in
    --bin-dir) [ $# -ge 2 ] || { echo "install-whiteboard.sh: --bin-dir needs a folder" >&2; exit 2; }; BIN_DIR="$2"; shift 2 ;;
    --no-setup) SETUP=0; shift ;;
    *) echo "install-whiteboard.sh: unknown option $1 (options: --bin-dir DIR, --no-setup)" >&2; exit 2 ;;
  esac
done

if [ "$(uname -s)" != "Darwin" ] || [ "$(uname -m)" != "arm64" ]; then
  echo "install-whiteboard.sh: whiteboard runs on macOS with Apple silicon only; this is $(uname -s) $(uname -m)." >&2
  exit 1
fi

ASSET="whiteboard-$VERSION-darwin-arm64.tar.gz"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/whiteboard-install.XXXXXX")
trap 'rm -rf "$TMP"' EXIT INT TERM

echo "Downloading $ASSET"
curl -fsSL "$RELEASES/$VERSION/$ASSET" -o "$TMP/$ASSET"
GOT=$(shasum -a 256 "$TMP/$ASSET" | cut -d ' ' -f 1)
if [ "$GOT" != "$SHA256" ]; then
  echo "install-whiteboard.sh: $ASSET does not match the pinned SHA-256; nothing was installed." >&2
  echo "  expected $SHA256" >&2
  echo "  got      $GOT" >&2
  exit 1
fi
echo "  SHA-256 matches"

tar -xzf "$TMP/$ASSET" -C "$TMP" whiteboard
mkdir -p "$BIN_DIR"
install -m 755 "$TMP/whiteboard" "$BIN_DIR/whiteboard"
xattr -d com.apple.quarantine "$BIN_DIR/whiteboard" 2>/dev/null || true
"$BIN_DIR/whiteboard" version

if [ "$SETUP" = 1 ]; then
  "$BIN_DIR/whiteboard" setup
fi

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "$BIN_DIR is not on PATH: call $BIN_DIR/whiteboard, or run export PATH=\"$BIN_DIR:\$PATH\" first." ;;
esac
