# whiteboard

whiteboard turns a scene file (JSON) into a whiteboard video. Everything happens on one
canvas with no cuts: a marker draws stroke by stroke, a pointer slides in to tap a drawing,
the camera pans on its own like a handheld operator, and the narration can run as subtitles.

It is a single binary written for AI agents. Before anything renders, a gate checks the scene
and refuses the ones that would come out wrong, with the fix spelled out in numbers.

```sh
whiteboard example narrated > scene.json
whiteboard check scene.json        # the gate: exit 0 passes, 1 refuses
whiteboard sheet scene.json        # a contact sheet to review
whiteboard render scene.json       # writes scene.mp4
```

It runs on macOS with Apple silicon. The first render unpacks the renderer into
`~/.cache/whiteboard` and downloads Chrome headless shell 149 once (a 98 MB download, 193 MB
unpacked). `check`, `plan`, `narration` and `spec` need neither.

Rendering takes a while: on the Mac mini this was built on, a 38-second video took about
6 minutes. A contact sheet takes a couple of seconds, so review with `sheet` before you render.

## Install

The agent skill, for Claude Code, Codex and other coding agents:

```sh
npx skills add utsmannn/whiteboard-video-maker
```

When the `whiteboard` binary is missing, the skill asks before installing it, then downloads
the release pinned in `scripts/install-whiteboard.sh`, checks it against the SHA-256 written
there and puts it in `~/.cache/whiteboard/bin`. It stays off the PATH, because the agent calls
it by its full path. To install or update the binary yourself, for use in a terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/utsmannn/whiteboard-video-maker/main/install.sh | sh
```

The script downloads the latest release (37 MB), verifies its checksum, installs the binary
into `~/.local/bin` and runs `whiteboard setup`, which unpacks the renderer and downloads Chrome.
Run it again to update. To pick a version or folder, pass options after `sh -s --`:
`--version v0.1.1`, `--bin-dir DIR`, `--no-setup`.

## Agent skill

`skills/whiteboard-video` teaches an agent to use the binary: plan the narration and the
board, loop on `whiteboard check`, review a contact sheet, add a voice-over, and render.
`references/patterns.md` holds four layouts that pass the gate (checklist, comparison, cycle,
map with pins). The test prompts used to check the skill live outside it, in
`evals/whiteboard-video/`, so they are not installed with it.

The voice-over comes from ElevenLabs or Google Gemini, with the user's own API key.
`scripts/voice.py` (Python 3, no packages) makes one clip per say line and speaks only the
changed lines on later runs. It reads the key from `ELEVENLABS_API_KEY` or `GEMINI_API_KEY`, in
the environment or in a `.env` file in the working or scene folder, and never prints it. The
skill asks the user which service to use, and to store a missing key there themselves rather
than paste it in the chat.

## Commands

| Command | What it does |
|---|---|
| `check <scene>` | Validates the scene. Every problem comes with a code, a location (`actions[5].y`) and a fix with numbers. |
| `plan <scene>` | When each action starts and ends, the narration cues and the camera moves. |
| `narration <scene> --format txt\|srt\|vtt\|json` | The voice-over script from the `say` lines, with timings. |
| `still <scene> --at end\|12.5\|cue:3\|action:7` | Renders one frame. |
| `sheet <scene> [--count 9 \| --every 5s \| --times ...]` | A grid of moments, each labelled with its time and action. |
| `render <scene> [-o out.mp4] [--no-sound] [--captions\|--no-captions] [--from t --to t]` | Runs the gate, then renders an H.264 MP4. |
| `spec [action]` | The full scene format, printed from the same tables the gate checks against. |
| `fonts`, `example`, `setup`, `version` | |

Every command accepts `--json` (machine output on stdout, progress on stderr) and `-q`.
Exit codes: 0 ok, 1 refused by the gate, 2 usage error, 3 runtime error. Use `-` to read the
scene from stdin.

## Scenes

```json
{
  "narration": { "captions": true },
  "actions": [
    { "type": "write", "id": "title", "text": "Cache", "x": 0, "y": -430, "size": 130, "color": "blue",
      "say": "Why does an app feel fast?" },
    { "type": "underline", "target": "title", "color": "red" },
    { "type": "rect", "id": "db", "x": 620, "y": 40, "w": 450, "h": 190, "color": "green" },
    { "type": "annotate", "target": "db", "text": "slow", "side": "bottom" },
    { "type": "stop", "dur": "1m30s", "freeze": true }
  ]
}
```

Coordinates are board pixels, with y pointing down and a limit of ±8000 each way. You do not
steer the camera step by step: it frames the first drawing, then pans when new work would
fall outside the frame.

| Action | Main fields | Notes |
|---|---|---|
| `write` | `text, x, y, size, align?, font?` | `size` is the cap height |
| `rect`, `ellipse`, `line` | position and size | |
| `path` | `d` / `file` / `shape`, `x, y`, `w?, h?` | any shape: icons, maps, doodles (see below) |
| `arrow` | `from, to, curve?` | an end given as an id attaches to that drawing's edge |
| `underline`, `circle`, `check` | `target` | |
| `annotate` | `target, text, side?, size?` | a label with a curved arrow to the target; without `side` it takes the emptiest side |
| `pen` | `color?, width?` | changes the marker for the actions after it; the hand leaves the frame to swap |
| `point` | `target, dur?` | a telescopic pointer slides in, taps twice and leaves |
| `camera` | `focus, zoom?, dur?` | for a specific shot only, such as a closing wide shot |
| `stop` | `dur, freeze?` | holds for seconds or minutes (`"2m"`, `"1:30"`), up to 30 minutes; `freeze` holds the camera dead still |

Fields any action can carry: `id`, `color`, `width`, `gap`, `speed`, `at` (start no earlier
than this time, which may be `"cue:3"`) and `say` (a narration line). `whiteboard spec` has
every field with its type, range and default.

## Shapes and maps

`path` draws any shape. Each piece (subpath, island, ring) becomes one marker stroke, and fills
are ignored.

The shape comes from one of three places: `d` (SVG path data inline), `file` (an `.svg` or
`.geojson` next to the scene) or `shape` (a name from the scene's top-level `shapes`, for shapes
you draw more than once).

With `w` and/or `h`, the shape is fitted into that box, centred on `(x, y)`. Without them,
`(x, y)` is where the source's origin lands and `scale` multiplies it. Shapes from files must
set `w` or `h`.

To cut detail, `largest` keeps the N biggest pieces, `minSize` drops pieces smaller than that
many pixels, and `simplify` smooths out wiggles smaller than that many pixels (3 to 6 looks
hand-drawn). `order` sets the drawing order: `source`, `size`, `x` (left to right) or `y` (top
to bottom). `backdrop: true` makes the shape a base layer, like a map, so pins on the coast and
route arrows across it pass the gate.

From SVG files, the binary reads path, polygon, polyline, line, rect, circle and ellipse, and
applies transforms. It skips text, images and `<use>` with a warning from the gate. From
GeoJSON it reads Polygon, MultiPolygon, LineString and MultiLineString, with a flat projection
that suits a country or a region.

```json
{ "type": "path", "file": "maps/indonesia.geojson", "x": 0, "y": 40, "w": 1500,
  "largest": 14, "simplify": 4, "order": "x", "color": "green", "backdrop": true }
```

For Indonesia, Natural Earth's 1:50m data (public domain) with `largest: 14, simplify: 4`
works well: the main islands read clearly and the small ones drop out. Without any reduction
(133 islands) the map turns into specks and takes 48 seconds to draw, and the gate warns with
`path.slow`. `whiteboard example peta` prints a ready scene: the map stored as a `shape`, with
pins, labels and a route.

## Narration and subtitles

1. Put `say` on the action it talks about. The action starts with its line, and the next line
   waits for this one to finish. Until there is real audio, the binary estimates each line's
   length from its word count (`narration.wpm`, default 150).
2. `whiteboard narration scene.json --format json` prints the lines for a text-to-speech tool.
3. For the voice-over, the simplest route is one clip per line (`voice/1.wav`, `voice/2.wav`,
   ...) with `"narration": { "clips": "voice" }`. Each line then lasts exactly as long as its
   clip, the drawing waits for the voice, and `render` mixes the clips in, so they cannot drift.
   For one continuous voice-over file, set `narration.audio` and `narration.subtitles` (SRT or
   VTT) instead. The gate matches `say` lines to cues in order and refuses the scene when the
   voice runs more than 2 seconds ahead of the drawing.
4. `narration.captions: true` shows the narration as subtitles, two lines at most, with long
   cues split into pages. The camera leaves room for them at the bottom of the frame.
   `--captions` and `--no-captions` override the scene for one command.

## The gate

Some of what it refuses: misspelled fields or actions (with a "did you mean"), ids used before
they are drawn, characters the font lacks, strokes of two drawings touching, text cramped in its
box (with a box size that fits), text too small on screen, a `video.end` that cuts off drawing
or narration, missing voice clips, and a voice that runs ahead of the drawing. The full list of
codes is at the end of `whiteboard spec`.

## Development

```sh
npm install
npm run studio          # Remotion preview in the browser
npm run check -- examples/narrated.json
npm run build:bin       # builds dist/whiteboard
```

`scripts/build-bin.sh` bundles the Remotion site without source maps, adds the compositor
(remotion, ffmpeg, ffprobe), packs both into `build/runtime.tar.gz`, compiles `src/cli/main.ts`
with `bun build --compile` and re-signs the result with `codesign`, since macOS kills Bun's
output otherwise. Remotion is pinned to 4.0.519 because 4.0.549 with Chrome 158 fails to render.

To release, raise `version` in `package.json`, commit, then run `scripts/release.sh`. It builds
the binary and uploads it to a GitHub release with its `.sha256` and `install.sh`. With
`--draft` the release stays hidden from the installer.

Environment variables: `WHITEBOARD_HOME` (cache folder, default `~/.cache/whiteboard`),
`WHITEBOARD_CHROME` (an existing Chrome headless shell) and `WHITEBOARD_RUNTIME` (an unpacked
runtime, for development).

### Fonts

The marker can only trace single-stroke fonts, which are centre lines rather than outlines. The
binary ships 18 of them from the `hersheytext` package (EMS fonts under SIL OFL, Hershey fonts
in the public domain), with `EMSTech` as the default. `npm run fonts:preview` renders all of them
to `out/fonts.png`. To add your own, put a single-line SVG font in `fonts/` and run `npm run fonts`.

### Layout

```
src/cli/                binary: commands, runtime (unpacking, Chrome), rendering and voice mixing
src/engine/spec.ts      the scene format as data, used by the gate and `whiteboard spec`
src/engine/gate.ts      validation, plus layout, narration and timing checks
src/engine/timeline.ts  scene to timeline: strokes, marker path, camera, pointer, sound, cues
src/engine/runtime.ts   per-frame evaluation: camera, marker
src/engine/narration.ts matching say lines to cues, splitting subtitles into pages
src/engine/vector.ts    SVG and GeoJSON to strokes: transforms, simplification, placement
src/remotion/           board, ink, tools, subtitles, contact sheet
examples/               ai-agent.json, narrated.json, peta.json
scripts/                build-bin.sh (binary), release.sh (GitHub release), font and texture tools
skills/whiteboard-video/ the agent skill: SKILL.md, reference patterns, voice.py
evals/whiteboard-video/  test prompts and graders for the skill
install.sh              installer for GitHub releases
```

## Licenses

[THIRD_PARTY.md](THIRD_PARTY.md) lists what the binary contains or downloads. Remotion has
its own license: free for individuals and for companies with up to 3 employees, while larger
companies need a company license.
