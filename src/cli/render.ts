import { spawnSync } from "node:child_process";
import { cpus } from "node:os";
import { existsSync, renameSync, rmSync } from "node:fs";
import type { Scene } from "../engine/timeline";
import { Remotion, RuntimeError, chrome, remotion, site, tool } from "./runtime";

type Log = (s: string) => void;

export type Renderer = { remotion: Remotion; chrome: string };

function setup(use?: Renderer) {
  const rm = use?.remotion ?? remotion();
  const browserExecutable = use?.chrome ?? chrome(rm);
  const common = { serveUrl: site(), binariesDirectory: null, browserExecutable, logLevel: "error" as const, chromeMode: "headless-shell" as const };
  return { rm, r: rm.renderer, common };
}

// Other Remotion 4 versions may refuse the site's bundle format.
async function explain<T>(rm: Remotion, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    const msg = (e as Error).message ?? "";
    if (/Incompatible site/.test(msg))
      throw new RuntimeError(
        `the Remotion at ${rm.dir} (${rm.version}) cannot open whiteboard's site`,
        "Run `whiteboard setup`: it tests the Remotion it finds and installs the version whiteboard is built with when that one does not work.",
      );
    throw e;
  }
}

export async function still(o: { scene: Scene; seconds: number; output: string; scale?: number; use?: Renderer }) {
  const { rm, r, common } = setup(o.use);
  return explain(rm, async () => {
    const inputProps = { scene: o.scene, sound: false };
    const composition = await r.selectComposition({ ...common, id: "Whiteboard", inputProps });
    const frame = Math.min(composition.durationInFrames - 1, Math.max(0, Math.round(o.seconds * composition.fps)));
    await r.renderStill({ ...common, composition, inputProps, frame, output: o.output, imageFormat: o.output.endsWith(".jpg") || o.output.endsWith(".jpeg") ? "jpeg" : "png", scale: o.scale ?? 1, overwrite: true });
    return { frame };
  });
}

export async function sheet(o: { scene: Scene; times: number[]; cols: number; cellWidth: number; output: string }) {
  const { rm, r, common } = setup();
  return explain(rm, async () => {
    const inputProps = { scene: o.scene, times: o.times, cols: o.cols, cellWidth: o.cellWidth };
    const composition = await r.selectComposition({ ...common, id: "Sheet", inputProps });
    await r.renderStill({ ...common, composition, inputProps, frame: 0, output: o.output, imageFormat: o.output.endsWith(".jpg") ? "jpeg" : "png", overwrite: true });
    return { width: composition.width, height: composition.height };
  });
}

/** Renders an image file (any format Chrome reads, SVG included) on white. */
export async function picture(o: { src: string; width: number; height: number; output: string }) {
  const { rm, r, common } = setup();
  return explain(rm, async () => {
    const inputProps = { src: o.src, width: o.width, height: o.height };
    const composition = await r.selectComposition({ ...common, id: "Picture", inputProps });
    await r.renderStill({ ...common, composition, inputProps, frame: 0, output: o.output, imageFormat: "png", overwrite: true });
  });
}

export type VideoOptions = {
  scene: Scene;
  output: string;
  sound: boolean;
  crf?: number;
  concurrency?: number;
  frameRange?: [number, number];
  /** Absolute paths, with start times in seconds. */
  voices: { path: string; start: number }[];
  log: Log;
};

export async function video(o: VideoOptions) {
  const { rm, r, common } = setup();
  const inputProps = { scene: o.scene, sound: o.sound };
  const composition = await explain(rm, () => r.selectComposition({ ...common, id: "Whiteboard", inputProps }));
  const concurrency = o.concurrency ?? Math.max(1, Math.min(8, Math.round(cpus().length / 2)));
  const silent = o.voices.length ? `${o.output}.board.mp4` : o.output;
  let last = -1;
  const t0 = Date.now();
  await r.renderMedia({
    ...common,
    composition,
    inputProps,
    codec: "h264",
    crf: o.crf,
    concurrency,
    outputLocation: silent,
    frameRange: o.frameRange ?? null,
    muted: !o.sound,
    enforceAudioTrack: o.sound,
    overwrite: true,
    imageFormat: "jpeg",
    jpegQuality: 92,
    onProgress: ({ progress, renderedFrames, encodedFrames }) => {
      const pct = Math.floor(progress * 100);
      if (pct >= last + 5 || (pct === 100 && last !== 100)) {
        last = pct;
        o.log(`render ${String(pct).padStart(3)}%  frames ${renderedFrames} rendered, ${encodedFrames} encoded  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
      }
    },
  });
  if (o.voices.length) {
    o.log(`mixing the voice-over (${o.voices.length} file${o.voices.length > 1 ? "s" : ""})...`);
    const from = o.frameRange ? o.frameRange[0] / composition.fps : 0;
    const to = o.frameRange ? (o.frameRange[1] + 1) / composition.fps : composition.durationInFrames / composition.fps;
    mixVoice(rm, silent, o.voices.map((v) => ({ ...v, start: v.start - from })), to - from, o.sound, o.output);
    rmSync(silent, { force: true });
  }
  const frames = o.frameRange ? o.frameRange[1] - o.frameRange[0] + 1 : composition.durationInFrames;
  return { frames, fps: composition.fps, seconds: frames / composition.fps, width: composition.width, height: composition.height };
}

// Marker sounds are ducked under the voice; the video keeps its length.
function mixVoice(rm: Remotion, board: string, voices: { path: string; start: number }[], length: number, boardHasAudio: boolean, out: string) {
  const tmp = `${out}.mix.mp4`;
  // In a partial render, clips starting before it are trimmed and ones after it dropped.
  const used = voices.filter((v) => v.start < length);
  const inputs = used.flatMap((v) => ["-i", v.path]);
  const parts = used.map((v, k) => {
    const shift = v.start >= 0 ? `adelay=${Math.round(v.start * 1000)}:all=1` : `atrim=start=${(-v.start).toFixed(3)},asetpts=PTS-STARTPTS`;
    return `[${k + 1}:a]aresample=48000,${shift}[v${k}]`;
  });
  const labels = used.map((_, k) => `[v${k}]`).join("");
  const filter = boardHasAudio
    ? `${parts.join(";")};[0:a]volume=0.7[m];[m]${labels}amix=inputs=${used.length + 1}:duration=first:normalize=0[a]`
    : `${parts.join(";")};${labels}amix=inputs=${used.length}:duration=longest:normalize=0,apad,atrim=end=${length.toFixed(3)}[a]`;
  const args = ["-y", "-v", "error", "-i", board, ...inputs, "-filter_complex", filter, "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", tmp];
  const ff = tool(rm, "ffmpeg");
  const r = spawnSync(ff.exe, args, ff.opts);
  if (r.status !== 0) {
    // Remotion's ffmpeg is a slim build; the system's may have the missing decoder.
    const sys = spawnSync("ffmpeg", args, { encoding: "utf8" });
    if (sys.status !== 0)
      throw new RuntimeError(`could not mix the voice-over: ${(r.stderr || "").trim().split("\n").slice(-3).join(" ")}`, "Convert the audio to WAV or MP3 and try again.");
  }
  if (!existsSync(tmp)) throw new RuntimeError("mixing the voice-over produced no file");
  renameSync(tmp, out);
}
