#!/bin/sh
# Install `whiteboard` (macOS on Apple silicon) from the GitHub releases of
# utsmannn/whiteboard-video-maker, then prepare everything it needs to render.
#
#   gh api -H "Accept: application/vnd.github.raw" repos/utsmannn/whiteboard-video-maker/contents/install.sh | sh
#
# Options, as flags (after `sh -s --` when piped) or environment variables:
#   --version v0.1.0   WHITEBOARD_VERSION     a release tag; default: the latest release
#   --bin-dir DIR      WHITEBOARD_BIN_DIR     where the binary goes; default: ~/.local/bin
#   --no-setup         WHITEBOARD_NO_SETUP=1  skip unpacking the renderer and downloading Chrome
#
# The repository is private: the script uses the GitHub CLI when it is logged in,
# otherwise a token in GH_TOKEN or GITHUB_TOKEN (scope: repo).
# Running it again updates to the latest release.
set -eu

REPO="utsmannn/whiteboard-video-maker"
VERSION="${WHITEBOARD_VERSION:-latest}"
BIN_DIR="${WHITEBOARD_BIN_DIR:-$HOME/.local/bin}"
SETUP=1
[ "${WHITEBOARD_NO_SETUP:-}" = "1" ] && SETUP=0

say() { printf '%s\n' "$*"; }
step() { printf '\033[1m› %s\033[0m\n' "$*"; }
die() {
  printf 'install.sh: %s\n' "$1" >&2
  [ $# -gt 1 ] && printf '  %s\n' "$2" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Install or update whiteboard from utsmannn/whiteboard-video-maker (private).
  --version TAG   a release tag, e.g. v0.1.0 (default: the latest release)
  --bin-dir DIR   where the binary goes (default: ~/.local/bin)
  --no-setup      skip unpacking the renderer and downloading Chrome
Access: a logged-in GitHub CLI, or GH_TOKEN / GITHUB_TOKEN with the repo scope.
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version) [ $# -ge 2 ] || die "--version needs a tag, e.g. v0.1.0"; VERSION="$2"; shift 2 ;;
    --version=*) VERSION="${1#*=}"; shift ;;
    --bin-dir) [ $# -ge 2 ] || die "--bin-dir needs a folder"; BIN_DIR="$2"; shift 2 ;;
    --bin-dir=*) BIN_DIR="${1#*=}"; shift ;;
    --no-setup) SETUP=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option $1" "Options: --version TAG, --bin-dir DIR, --no-setup." ;;
  esac
done

# 1. This machine ------------------------------------------------------------------
[ "$(uname -s)" = "Darwin" ] && [ "$(uname -m)" = "arm64" ] ||
  die "whiteboard renders on macOS with Apple silicon only; this is $(uname -s) $(uname -m)."
for tool in tar shasum curl; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool is missing" "It ships with macOS; check your PATH."
done

# 2. Access to the private repository --------------------------------------------------
TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  VIA=gh
elif [ -n "$TOKEN" ]; then
  VIA=token
else
  die "cannot reach the private repository $REPO" \
    "Log in with \`gh auth login\` (brew install gh), or set GH_TOKEN to a token with the repo scope."
fi

api() { # api PATH -> JSON on stdout
  if [ "$VIA" = gh ]; then gh api "$1"
  else curl -fsSL -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" "https://api.github.com/$1"
  fi
}

TMP=$(mktemp -d "${TMPDIR:-/tmp}/whiteboard-install.XXXXXX")
trap 'rm -rf "$TMP"' EXIT INT TERM

# 3. Which release ----------------------------------------------------------------------
step "Finding the release"
if [ "$VERSION" = "latest" ]; then
  api "repos/$REPO/releases/latest" > "$TMP/release.json" 2>/dev/null || die "no release found in $REPO" "Publish one with scripts/release.sh."
else
  api "repos/$REPO/releases/tags/$VERSION" > "$TMP/release.json" 2>/dev/null || die "there is no release $VERSION in $REPO"
fi
TAG=$(plutil -extract tag_name raw -o - "$TMP/release.json")
ASSET="whiteboard-$TAG-darwin-arm64.tar.gz"
say "  $TAG"

# 4. Download and verify ------------------------------------------------------------------
step "Downloading $ASSET"
if [ "$VIA" = gh ]; then
  gh release download "$TAG" --repo "$REPO" --pattern "$ASSET" --pattern "$ASSET.sha256" --dir "$TMP"
else
  # Asset downloads go through the API with the asset's own URL.
  i=0
  while name=$(plutil -extract "assets.$i.name" raw -o - "$TMP/release.json" 2>/dev/null); do
    case "$name" in
      "$ASSET"|"$ASSET.sha256")
        url=$(plutil -extract "assets.$i.url" raw -o - "$TMP/release.json")
        curl -fsSL -H "Authorization: Bearer $TOKEN" -H "Accept: application/octet-stream" "$url" -o "$TMP/$name" ;;
    esac
    i=$((i + 1))
  done
fi
[ -f "$TMP/$ASSET" ] && [ -f "$TMP/$ASSET.sha256" ] || die "the release $TAG has no $ASSET (or its .sha256)"
(cd "$TMP" && shasum -a 256 -c "$ASSET.sha256" >/dev/null) || die "the download does not match its checksum" "Run the script again."
say "  checksum ok"

# 5. Install ----------------------------------------------------------------------------
step "Installing into $BIN_DIR"
tar -xzf "$TMP/$ASSET" -C "$TMP"
[ -f "$TMP/whiteboard" ] || die "the archive has no whiteboard binary"
PREVIOUS=""
[ -x "$BIN_DIR/whiteboard" ] && PREVIOUS=$("$BIN_DIR/whiteboard" version --json 2>/dev/null | sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' || true)
mkdir -p "$BIN_DIR"
install -m 755 "$TMP/whiteboard" "$BIN_DIR/whiteboard"
xattr -d com.apple.quarantine "$BIN_DIR/whiteboard" 2>/dev/null || true
"$BIN_DIR/whiteboard" version >/dev/null || die "the installed binary does not start" "Remove $BIN_DIR/whiteboard and try again."
if [ -n "$PREVIOUS" ]; then say "  replaced $PREVIOUS"; fi
say "  $("$BIN_DIR/whiteboard" version)"

# 6. Renderer and Chrome ----------------------------------------------------------------
if [ "$SETUP" = 1 ]; then
  step "Preparing the renderer (Chrome headless shell is about 90 MB, downloaded once)"
  "$BIN_DIR/whiteboard" setup
else
  say "  skipped the renderer setup; the first render will do it (or run \`whiteboard setup\`)"
fi

# 7. PATH ----------------------------------------------------------------------------------
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    case "${SHELL:-}" in
      */zsh) RC="$HOME/.zshrc" ;;
      */bash) RC="$HOME/.bash_profile" ;;
      *) RC="your shell's startup file" ;;
    esac
    say ""
    say "$BIN_DIR is not on your PATH. Add it with:"
    say "  echo 'export PATH=\"$BIN_DIR:\$PATH\"' >> $RC && export PATH=\"$BIN_DIR:\$PATH\""
    ;;
esac

say ""
say "Done. Try:"
say "  whiteboard example narrated > scene.json && whiteboard check scene.json && whiteboard sheet scene.json"
