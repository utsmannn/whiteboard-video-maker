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
COPYFILE_DISABLE=1 tar -czf "$STAGE/$ASSET" -C "$STAGE/pkg" whiteboard THIRD_PARTY.md
(cd "$STAGE" && shasum -a 256 "$ASSET" > "$ASSET.sha256")
cp install.sh "$STAGE/"

NOTES=$(cat <<EOF
macOS on Apple silicon. Install or update:

\`\`\`sh
curl -fsSL https://raw.githubusercontent.com/$REPO/main/install.sh | sh
\`\`\`

A specific version: \`... | sh -s -- --version $TAG\`

The agent skill, which installs the binary by itself when it is missing: \`npx skills add $REPO\`
EOF
)

gh release create "$TAG" --repo "$REPO" --target "$(git rev-parse HEAD)" --title "whiteboard $TAG" --notes "$NOTES" $DRAFT \
  "$STAGE/$ASSET" "$STAGE/$ASSET.sha256" "$STAGE/install.sh"
echo "✓ released $TAG ($(du -h "$STAGE/$ASSET" | cut -f1) download)"

# The skill installs only the release and checksum pinned in its installer.
if [ -z "$DRAFT" ]; then
  PIN=skills/whiteboard-video/scripts/install-whiteboard.sh
  SHA=$(cut -d ' ' -f 1 "$STAGE/$ASSET.sha256")
  sed -i '' -e "s/^VERSION=.*/VERSION=\"$TAG\"/" -e "s/^SHA256=.*/SHA256=\"$SHA\"/" "$PIN"
  git add "$PIN"
  git commit --quiet -m "Pin the skill's installer to $TAG"
  git push --quiet origin HEAD
  echo "✓ pinned $PIN to $TAG"
fi
