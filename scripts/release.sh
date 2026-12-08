#!/bin/sh
# Build the binary and publish it as a GitHub release of utsmannn/whiteboard-video-maker.
#   scripts/release.sh            the version comes from package.json (tag v<version>)
#   scripts/release.sh --draft    a draft release, not visible to install.sh
# Assets: whiteboard-<tag>-darwin-arm64.tar.gz, its .sha256, and install.sh.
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
macOS on Apple silicon. Install or update (needs \`gh auth login\` or GH_TOKEN, the repo is private):

\`\`\`sh
gh api -H "Accept: application/vnd.github.raw" repos/$REPO/contents/install.sh | sh
\`\`\`

A specific version: \`... | sh -s -- --version $TAG\`
EOF
)

gh release create "$TAG" --repo "$REPO" --target "$(git rev-parse HEAD)" --title "whiteboard $TAG" --notes "$NOTES" $DRAFT \
  "$STAGE/$ASSET" "$STAGE/$ASSET.sha256" "$STAGE/install.sh"
echo "✓ released $TAG ($(du -h "$STAGE/$ASSET" | cut -f1) download)"
