#!/bin/sh
# Builds the binary and publishes it as a GitHub release of utsmannn/whiteboard-video-maker.
# Usage: scripts/release.sh [--draft]   (tag v<package.json version>; drafts are hidden from install.sh)
set -eu
cd "$(dirname "$0")/.."

REPO="utsmannn/whiteboard-video-maker"
VERSION=$(node -p "require('./package.json').version")
TAG="v$VERSION"
DRAFT=""
[ "${1:-}" = "--draft" ] && DRAFT="--draft"

[ -z "$(git status --porcelain)" ] || { echo "release.sh: commit or stash your changes first" >&2; exit 1; }
if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  echo "release.sh: $TAG is already released; raise the version in package.json" >&2
  exit 1
fi
git push --quiet origin HEAD

sh scripts/build-bin.sh

STAGE=dist/release
ASSET="whiteboard-$TAG-darwin-arm64.tar.gz"
rm -rf "$STAGE" && mkdir -p "$STAGE/pkg"
cp dist/whiteboard THIRD_PARTY.md "$STAGE/pkg/"
mkdir -p "$STAGE/pkg/skills/whiteboard-video"
cp -R skills/whiteboard-video/SKILL.md skills/whiteboard-video/references skills/whiteboard-video/scripts "$STAGE/pkg/skills/whiteboard-video/"
find "$STAGE/pkg/skills" \( -name __pycache__ -o -name .DS_Store \) -prune -exec rm -rf {} +
COPYFILE_DISABLE=1 tar -czf "$STAGE/$ASSET" -C "$STAGE/pkg" whiteboard THIRD_PARTY.md skills
(cd "$STAGE" && shasum -a 256 "$ASSET" > "$ASSET.sha256")
cp install.sh "$STAGE/"

NOTES=$(cat <<EOF
macOS on Apple silicon. Install or update:

\`\`\`sh
curl -fsSL https://raw.githubusercontent.com/$REPO/main/install.sh | sh
\`\`\`

A specific version: \`... | sh -s -- --version $TAG\`
EOF
)

gh release create "$TAG" --repo "$REPO" --target "$(git rev-parse HEAD)" --title "whiteboard $TAG" --notes "$NOTES" $DRAFT \
  "$STAGE/$ASSET" "$STAGE/$ASSET.sha256" "$STAGE/install.sh"
echo "✓ released $TAG ($(du -h "$STAGE/$ASSET" | cut -f1) download)"
