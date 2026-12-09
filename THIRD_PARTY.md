# Third-party software and data

The skill contains, or has npm and Remotion install, the following.

| Component | Where | Use | License |
|---|---|---|---|
| [Remotion](https://www.remotion.dev) 4.0.519: `remotion` | in the pre-built site (`site/bundle.js`) | rendering | [Remotion License](https://www.remotion.dev/license): free for individuals and companies with up to 3 employees; larger companies need a company license |
| @remotion/paths 4.0.519 | in the site and in `scripts/whiteboard.mjs` | path geometry | MIT |
| @remotion/renderer and compositor 4.0.519 | installed by `whiteboard setup` when no usable Remotion is found | rendering | Remotion License |
| [FFmpeg](https://ffmpeg.org) | inside the Remotion compositor | encoding, audio mixing | LGPL 2.1 |
| [React](https://react.dev) and react-dom | in the site | components | MIT |
| Chrome headless shell 149 | downloaded by Remotion from Google's Chrome for Testing | rendering frames | [Chromium licenses](https://www.chromium.org/chromium-projects/) |
| EMS single-line fonts (via [hersheytext](https://github.com/techninja/hersheytext)) | in the site and the CLI | handwriting | SIL Open Font License 1.1 |
| Hershey fonts (via hersheytext) | in the site and the CLI | handwriting | public domain |
| ArabicLine, single-line strokes traced from [Noto Sans Arabic](https://github.com/notofonts/arabic) Thin | in the site and the CLI | Arabic and Persian handwriting | SIL Open Font License 1.1 |
| [HarfBuzz](https://github.com/harfbuzz/harfbuzzjs) (harfbuzzjs) | development only, to build ArabicLine | Arabic shaping | MIT |
| [Natural Earth](https://www.naturalearthdata.com) 1:50m countries | Indonesia outline in `whiteboard example peta` | map example | public domain |
