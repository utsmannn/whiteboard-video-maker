<img src="docs/banner.webp" alt="A hand-drawn diagram that turns from a whiteboard into a chalkboard, with the word whiteboard across both" width="100%">

# whiteboard

whiteboard turns a scene file (JSON) into a whiteboard video. Everything happens on one
canvas with no cuts: a marker draws stroke by stroke, a pointer slides in to tap a drawing,
the camera pans on its own like a handheld operator, and the narration can run as subtitles.

It is a command-line tool written for AI agents and ships as an agent skill: a Node.js script
and a pre-built Remotion site, with no binary. Before anything renders, a gate checks the scene
and refuses the ones that would come out wrong, with the fix spelled out in numbers.

```sh
whiteboard example narrated > scene.json
whiteboard check scene.json        # the gate: exit 0 passes, 1 refuses
whiteboard sheet scene.json        # a contact sheet to review
whiteboard render scene.json       # writes scene.mp4
```

Here `whiteboard` stands for `node <skill folder>/scripts/whiteboard.mjs`. It needs Node.js 18 or
newer. `check`, `plan`, `narration` and `spec` need nothing else.

Rendering goes through Remotion. `whiteboard setup` uses a Remotion that is already installed,
in the current project or the global npm folder, when it can open the skill's site. Otherwise
it installs @remotion/renderer 4.0.519 into `~/.cache/whiteboard/remotion` with npm, from the
lockfile in the skill. Remotion then downloads Chrome headless shell once (98 MB). Rendering
should work wherever Remotion does, but it has only been tested on macOS with Apple silicon.

Rendering takes a while: on the Mac mini this was built on, a 36-second video took about
6 minutes. A contact sheet takes a few seconds, so review with `sheet` before you render.

## Samples

Each of these was made by an AI agent with the skill. Click a picture to play the video.

| [![How an agent harness works](docs/samples/agent-harness.jpg)](https://cdn.kiatkoding.com/main/whiteboard-video/agent-harness-chalkboard.mp4) | [![Europe's quest for spices](docs/samples/europe-spices.jpg)](https://cdn.kiatkoding.com/main/whiteboard-video/europe-spice-route-chalkboard.mp4) |
|---|---|
| **How an agent harness works**: the loop, tool calls, MCP and compaction. Chalkboard, English voice-over and captions, 854x480, 2:13. | **Europe's quest for spices**: a map tour from Lisbon round the Cape of Good Hope to Calicut and Maluku. Chalkboard, captions, 854x480, 1:09. |
| [![Max Weber's philosophy](docs/samples/max-weber.jpg)](https://cdn.kiatkoding.com/main/whiteboard-video/max-weber-philosophy-meguri.mp4) | [![A short history of zero](docs/samples/zero.jpg)](https://cdn.kiatkoding.com/main/whiteboard-video/zero-history-whiteboard.mp4) |
| **Max Weber's philosophy**: his sources, ideas and legacy, with traced drawings of Weber. Whiteboard, 1920x1080, 1:05. | **A short history of zero**: from Babylon and Brahmagupta to the Arabic *sifr*, Fibonacci and binary, with Arabic handwriting. Whiteboard, English voice-over, 854x480, 1:28. |

## Install

The agent skill, for Claude Code, Codex and other coding agents:

```sh
npx skills add utsmannn/whiteboard-video-maker
```

That copies the skill folder and nothing else. Before the first render the skill runs
`whiteboard version`, and if rendering is not ready, it asks you before running
`whiteboard setup`. To use the CLI from a terminal, call the installed copy or a clone of this
repository with `node`, as above.

## Agent skill

`skills/whiteboard-video` teaches an agent to use the CLI: agree on a brief with the user (the
topic, the outline, length, format and board) before building anything, plan the narration and
the board, loop on `whiteboard check`, review a contact sheet, add a voice-over, and render.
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
| `trace <picture> [--mode auto\|face\|lines\|edges\|fill] [--detail low\|medium\|high]` | Turns a PNG, JPEG, WebP, GIF or SVG into an SVG of simple strokes for `path`: a face, an animal, an object. |
| `spec [action]` | The full scene format, printed from the same tables the gate checks against. |
| `version` | Whether rendering is ready: the Remotion it would use, or why it passed one over. Changes nothing. |
| `setup` | Gets rendering ready: tries a Remotion already installed, installs the pinned one if needed, and has Remotion download Chrome. |
| `fonts`, `example` | |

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

`"style": { "theme": "chalkboard" }` draws in chalk on black slate, and `greenboard` on green
slate; the default is `whiteboard`. Named colours (`black`, `white`, `blue`, `red`, `green`,
`yellow`) keep their role in each theme: `black` and `white` are the main ink, dark marker on a
whiteboard and white chalk on slate. The chalk themes also swap the marker for a chalk stick
and its sounds.

Coordinates are board pixels, with y pointing down and a limit of ±8000 each way. You do not
steer the camera step by step: it frames the first drawing, then moves when new work would
fall outside the frame or would show much bigger closer up. A drawing's `camera` field changes
that for itself: `hold` keeps the shot, `follow` pans with the pen at the same zoom.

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
| `camera` | `focus, zoom?, dur?, hold?` | for a specific shot, such as a wide or closing shot; `hold` keeps it for the drawings after it |
| `stop` | `dur, freeze?` | holds for seconds or minutes (`"2m"`, `"1:30"`), up to 30 minutes; `freeze` holds the camera dead still |

Fields any drawing can carry: `id`, `color`, `width`, `gap`, `speed` (2 draws in half the
time, pen lifts included), `dur` (the seconds all its strokes take, which overrides `speed`),
`camera` (`auto`, `hold` or `follow`), `at` (start no earlier than this time, which may be
`"cue:3"`) and `say` (a narration line). `whiteboard spec` has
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

From SVG files, whiteboard reads path, polygon, polyline, line, rect, circle and ellipse, and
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

### Sketches from pictures

`whiteboard trace` turns a picture into strokes, simplified the way a map is: a few long lines
instead of every detail. `--mode edges` finds the edges in a photo or a coloured illustration
(Canny edge detection on each colour channel), `lines` takes the centre line of line art, and
`fill` the outline of solid shapes; `auto` picks from the picture's colours. `--detail low`,
`medium` or `high` sets the working size, the blur and how many strokes stay (60, 140 or 280,
longest first). Chrome reads the picture, so `trace` needs rendering set up.

`--mode face`, which `auto` picks when a photo has a face, keeps the edges only around each face.
The face itself comes from 68 landmarks found by [face-api](https://github.com/vladmandic/face-api)'s
tiny face detector and landmark model, run on TensorFlow.js's plain JavaScript CPU backend in
about a second. They are drawn as smooth curves: jaw, brows, eyes with pupils, nose and mouth,
plus smile lines when the photo's edges show them. This is a separate file, `scripts/face.mjs`,
with its two models (0.6 MB) in `scripts/face-models/`, so other commands never load it.

```sh
whiteboard trace portrait.jpg -o face.svg
```

```json
{ "type": "path", "file": "face.svg", "x": 0, "y": 0, "h": 500, "dur": 6 }
```

## Arabic and Persian

Text with Arabic letters is written right to left in ArabicLine, a single-line hand made from
Noto Sans Arabic Thin, whatever font the scene sets. Letters take their joining forms, lam and
alef become one ligature, each joined stretch is written before its dots, and Latin words and
numbers in the line keep their own order. `size` is the height of alef. Vowel marks are left
out.

## Narration and subtitles

1. Put `say` on the action it talks about. The action starts with its line, and the next line
   waits for this one to finish. Until there is real audio, whiteboard estimates each line's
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
npm run build           # builds the skill's site/ and scripts/ (whiteboard.mjs, face.mjs)
npm run check -- examples/narrated.json
```

`scripts/build-skill.mjs` bundles the Remotion site into `skills/whiteboard-video/site`, unminified
and without source maps or the Studio's lazy chunks, and the CLI with esbuild into
`skills/whiteboard-video/scripts/whiteboard.mjs`. Face detection is bundled on its own into
`scripts/face.mjs` (face-api with only TensorFlow.js's core and CPU backend), and its two models
are copied from the face-api package into `scripts/face-models/`. All of them are committed, because `npx skills add`
copies the skill folder from the repository as it is. `npm run build:check` fails when they are
out of date, so run it before committing.

Remotion is pinned to 4.0.519, both in `package.json` and in `skills/whiteboard-video/remotion/`,
and the build refuses to run when the two differ. Remotion 4.0.549 reads a newer site format
and cannot open a site built with 4.0.519. `WHITEBOARD_DEBUG=1` prints stack traces for
unexpected errors.

### Fonts

The marker can only trace single-stroke fonts, which are centre lines rather than outlines. The
skill ships 18 of them from the `hersheytext` package (EMS fonts under SIL OFL, Hershey fonts
in the public domain), with `EMSTech` as the default. `npm run fonts:preview` renders all of them
to `out/fonts.png`. To add your own, put a single-line SVG font in `fonts/` and run `npm run fonts`.

No open single-line Arabic font exists, so `scripts/build-arabic.mjs` makes one: it shapes every
letter in each joining form with HarfBuzz (`harfbuzzjs`, a dev dependency), fills the outline
into a bitmap and thins it to its centre line with the same tracer `whiteboard trace` uses.
`src/fonts/Arabic.json` comes from
[Noto Sans Arabic Thin](https://github.com/notofonts/arabic):

```sh
node scripts/build-arabic.mjs NotoSansArabic-Thin.ttf
```

The marker sounds are `public/marker.wav`, a scribble used for writing, and `public/line.wav`,
a steady drag for lines and shapes. The chalk themes use `public/chalk-write.wav` and
`public/chalk-line.wav`. `scripts/make-sounds.mjs` synthesises all but `marker.wav`.

### Layout

```
src/cli/                CLI: commands, finding or installing Remotion, rendering, voice mixing
src/engine/spec.ts      the scene format as data, used by the gate and `whiteboard spec`
src/engine/gate.ts      validation, plus layout, narration and timing checks
src/engine/timeline.ts  scene to timeline: strokes, marker path, camera, pointer, sound, cues
src/engine/runtime.ts   per-frame evaluation: camera, marker
src/engine/narration.ts matching say lines to cues, splitting subtitles into pages
src/engine/vector.ts    SVG and GeoJSON to strokes: transforms, simplification, placement
src/engine/font.ts      handwriting layout, Arabic joining and right-to-left lines
src/engine/theme.ts     board themes: surface, ink palette, marker or chalk
src/trace/              bitmap to strokes, picture to sketch, faces from landmarks
src/remotion/           board, ink, tools, subtitles, contact sheet
examples/               ai-agent.json, narrated.json, peta.json
docs/                   the README banner and thumbnails for the sample videos
scripts/                build-skill.mjs (the skill's built files), font, sound and texture tools
skills/whiteboard-video/ the agent skill: SKILL.md, references, scripts (whiteboard.mjs, face.mjs, voice.py),
                        site/ (built), remotion/ (the pinned renderer and its lockfile)
evals/whiteboard-video/  test prompts and graders for the skill
```

## Licenses

[THIRD_PARTY.md](THIRD_PARTY.md) lists what the skill contains or downloads. Remotion has
its own license: free for individuals and for companies with up to 3 employees, while larger
companies need a company license.
