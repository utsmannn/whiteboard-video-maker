#!/bin/sh
# Builds public/board-texture.png: a seamless 1024px tile of whiteboard wear, as dark
# marks on transparency: fine grain, broad mottling and a few faint wipe streaks.
# Eraser swirls and ghost writing are drawn by the renderer, not baked in here.
# Seamless because every blur wraps around the tile edges (-virtual-pixel tile).
set -e
cd "$(dirname "$0")/.."
T=$(mktemp -d)
S=1024
magick -size ${S}x${S} xc: -seed 11 +noise Random -colorspace gray -virtual-pixel tile -blur 0x0.6 -auto-level -level 30%,70% "$T/grain.png"
magick -size ${S}x${S} xc: -seed 12 +noise Random -colorspace gray -virtual-pixel tile -blur 0x48 -auto-level "$T/mottle.png"
magick -size ${S}x${S} xc: -seed 13 +noise Random -colorspace gray -virtual-pixel tile -blur 0x3 -motion-blur 0x160+0 -motion-blur 0x160+180 -auto-level -level 0%,35% "$T/streak.png"
# Darkness per pixel = weighted wear; then use it as alpha over a cool grey.
magick "$T/grain.png" -negate -level 50%,100% -evaluate multiply 0.025 "$T/g.png"
magick "$T/mottle.png" -negate -evaluate multiply 0.05 "$T/m.png"
magick "$T/streak.png" -negate -evaluate multiply 0.03 "$T/s.png"
magick "$T/g.png" "$T/m.png" "$T/s.png" -evaluate-sequence add "$T/alpha.png"
magick -size ${S}x${S} xc:"#5b6672" "$T/alpha.png" -alpha off -compose CopyOpacity -composite public/board-texture.png
rm -rf "$T"
echo "wrote public/board-texture.png"
