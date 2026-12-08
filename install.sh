#!/bin/sh
# Installs or updates `whiteboard` from the GitHub releases of utsmannn/whiteboard-video-maker
# with its agent skill, then runs `whiteboard setup`. Options: --help.
#   curl -fsSL https://raw.githubusercontent.com/utsmannn/whiteboard-video-maker/main/install.sh | sh
set -eu

REPO="utsmannn/whiteboard-video-maker"
URL="https://github.com/$REPO"
VERSION="${WHITEBOARD_VERSION:-latest}"
BIN_DIR="${WHITEBOARD_BIN_DIR:-$HOME/.local/bin}"
SKILL_DIR="${WHITEBOARD_SKILL_DIR:-$HOME/.claude/skills}"
SKILL=1
[ "${WHITEBOARD_NO_SKILL:-}" = "1" ] && SKILL=0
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
Installs or updates whiteboard from utsmannn/whiteboard-video-maker.
When piped into sh, pass options after `sh -s --`.
  --version TAG    a release tag, e.g. v0.1.0 (default: the latest)        env WHITEBOARD_VERSION
  --bin-dir DIR    where the binary goes (default: ~/.local/bin)           env WHITEBOARD_BIN_DIR
  --no-setup       skip unpacking the renderer and downloading Chrome      env WHITEBOARD_NO_SETUP=1
  --skill-dir DIR  where the agent skill goes (default: ~/.claude/skills)  env WHITEBOARD_SKILL_DIR
  --no-skill       do not install the agent skill                          env WHITEBOARD_NO_SKILL=1
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version) [ $# -ge 2 ] || die "--version needs a tag, e.g. v0.1.0"; VERSION="$2"; shift 2 ;;
    --version=*) VERSION="${1#*=}"; shift ;;
    --bin-dir) [ $# -ge 2 ] || die "--bin-dir needs a folder"; BIN_DIR="$2"; shift 2 ;;
    --bin-dir=*) BIN_DIR="${1#*=}"; shift ;;
    --no-setup) SETUP=0; shift ;;
    --skill-dir) [ $# -ge 2 ] || die "--skill-dir needs a folder"; SKILL_DIR="$2"; shift 2 ;;
    --skill-dir=*) SKILL_DIR="${1#*=}"; shift ;;
    --no-skill) SKILL=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option $1" "Options: --version TAG, --bin-dir DIR, --no-setup, --skill-dir DIR, --no-skill." ;;
  esac
done

[ "$(uname -s)" = "Darwin" ] && [ "$(uname -m)" = "arm64" ] ||
  die "whiteboard renders on macOS with Apple silicon only; this is $(uname -s) $(uname -m)."
for tool in tar shasum curl; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool is missing" "It ships with macOS; check your PATH."
done

TMP=$(mktemp -d "${TMPDIR:-/tmp}/whiteboard-install.XXXXXX")
trap 'rm -rf "$TMP"' EXIT INT TERM

step "Finding the release"
if [ "$VERSION" = "latest" ]; then
  # GitHub redirects /releases/latest to the newest release's tag page.
  TAG=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$URL/releases/latest") || die "cannot reach $URL" "Check the internet connection and try again."
  TAG=${TAG##*/}
  case "$TAG" in v*) ;; *) die "no release found in $REPO" "Publish one with scripts/release.sh." ;; esac
else
  case "$VERSION" in v*) TAG="$VERSION" ;; *) TAG="v$VERSION" ;; esac
fi
ASSET="whiteboard-$TAG-darwin-arm64.tar.gz"
say "  $TAG"

step "Downloading $ASSET"
for f in "$ASSET" "$ASSET.sha256"; do
  curl -fsSL "$URL/releases/download/$TAG/$f" -o "$TMP/$f" || die "could not download $f" "Check that $TAG is listed at $URL/releases."
done
(cd "$TMP" && shasum -a 256 -c "$ASSET.sha256" >/dev/null) || die "the download does not match its checksum" "Run the script again."
say "  checksum ok"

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

# Releases before v0.1.1 carry no skill.
if [ "$SKILL" = 1 ] && [ -f "$TMP/skills/whiteboard-video/SKILL.md" ]; then
  step "Installing the agent skill into $SKILL_DIR/whiteboard-video"
  mkdir -p "$SKILL_DIR"
  rm -rf "$SKILL_DIR/whiteboard-video"
  cp -R "$TMP/skills/whiteboard-video" "$SKILL_DIR/whiteboard-video"
fi

if [ "$SETUP" = 1 ]; then
  step "Preparing the renderer (Chrome headless shell is a 98 MB download, once)"
  "$BIN_DIR/whiteboard" setup
else
  say "  skipped the renderer setup; the first render will do it (or run \`whiteboard setup\`)"
fi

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
