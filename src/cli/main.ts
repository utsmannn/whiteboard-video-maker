// whiteboard CLI: scene JSON in, video out, once the gate passes the scene.
// Exit codes: 0 ok, 1 refused by the gate, 2 usage error, 3 runtime error.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import aiAgent from "../../examples/ai-agent.json";
import narrated from "../../examples/narrated.json";
import peta from "../../examples/peta.json";
import { FONTS } from "../engine/font";
import { Issue, Report, clipPath, gate } from "../engine/gate";
import { numberClips } from "../engine/narration";
import { AUDIO_EXTS, MAX_PIECES } from "../engine/spec";
import { DETAIL, Detail, Mode, decodePng, guessMode, imageSize, rgbBytes, sketch } from "../trace/image";
import type { Pt } from "../trace/trace";
import { Cue, formatTime, parseTime } from "../engine/time";
import { Scene, Timeline } from "../engine/timeline";
import { FlagSpec, Parsed, UsageError, num, parse, suggest } from "./args";
import { specJson, specText } from "./docs";
import { Remotion, RuntimeError, ensureChrome, findRemotion, installRemotion, markReady, pinnedVersion, probeSeconds, readyChrome, sizeOf } from "./runtime";

const VERSION_STR = typeof VERSION === "string" ? VERSION : "dev";
const EXAMPLES: Record<string, unknown> = { "ai-agent": aiAgent, narrated, peta };

type Ctx = { json: boolean; quiet: boolean; log: (s: string) => void };
type Command = { usage: string; doc: string; flags: FlagSpec; run: (p: Parsed, ctx: Ctx) => Promise<number> };

const out = (s: string) => process.stdout.write(s.endsWith("\n") ? s : s + "\n");
const emit = (ctx: Ctx, obj: unknown, human: () => string) => out(ctx.json ? JSON.stringify(obj, null, 2) : human());

type Loaded = { input: unknown; dir: string; label: string; base: string };

function readScene(arg: string | undefined): Loaded | { invalid: Issue; label: string } {
  if (!arg) throw new UsageError("which scene? give the path of a scene JSON file, or - to read it from stdin", "`whiteboard example > scene.json` writes one to start from.");
  const fromStdin = arg === "-";
  const path = fromStdin ? "<stdin>" : resolve(arg);
  if (!fromStdin && !existsSync(path)) throw new UsageError(`no such file: ${arg}`);
  const text = fromStdin ? readFileSync(0, "utf8") : readFileSync(path, "utf8");
  const label = fromStdin ? "<stdin>" : arg;
  try {
    const input = JSON.parse(text);
    return { input, dir: fromStdin ? process.cwd() : dirname(path), label, base: fromStdin ? "scene" : basename(path, extname(path)) };
  } catch (e) {
    const msg = (e as Error).message;
    const pos = /position (\d+)/.exec(msg);
    let where = "";
    if (pos) {
      const before = text.slice(0, Number(pos[1]));
      where = ` (line ${before.split("\n").length}, column ${before.length - before.lastIndexOf("\n")})`;
    }
    return { invalid: { code: "scene.invalid_json", severity: "error", message: `${label} is not valid JSON${where}: ${msg}`, hint: "Check for trailing commas, comments and unquoted keys." }, label };
  }
}

/** Gate a scene file, reading its subtitles and measuring its audio. */
async function check(arg: string | undefined, flags: Parsed["flags"]) {
  const loaded = readScene(arg);
  if ("invalid" in loaded)
    return { report: { ok: false, errors: [loaded.invalid], warnings: [] } as Report, label: loaded.label, scene: undefined, timeline: undefined, dir: process.cwd(), base: "scene" };
  const { input, dir, label, base } = loaded;
  const captions = flags.captions === true ? true : flags["no-captions"] === true ? false : undefined;
  if (captions !== undefined && typeof input === "object" && input !== null && !Array.isArray(input)) {
    const o = input as { narration?: Record<string, unknown> };
    o.narration = { ...(o.narration ?? {}), captions };
  }
  // Measure the audio up front: the gate itself never touches the disk.
  const seconds = new Map<string, number | undefined>();
  const narr = (input as { narration?: { audio?: unknown; clips?: unknown } })?.narration;
  const audioFiles: string[] = [];
  if (typeof narr?.audio === "string") audioFiles.push(narr.audio);
  if (typeof narr?.clips === "string") audioFiles.push(...(listDir(resolve(dir, narr.clips)) ?? []).map((f) => clipPath(narr.clips as string, f)));
  for (const rel of audioFiles) {
    if (!AUDIO_EXTS.includes(extname(rel).toLowerCase())) continue;
    const p = resolve(dir, rel);
    seconds.set(rel, existsSync(p) ? probeSeconds(p) : undefined);
  }
  const result = gate(input, {
    strict: flags.strict === true,
    loader: {
      readText: (p) => {
        const full = resolve(dir, p);
        return existsSync(full) ? readFileSync(full, "utf8") : undefined;
      },
      audioSeconds: (p) => seconds.get(p),
      listDir: (p) => listDir(resolve(dir, p)),
    },
  });
  return { ...result, label, dir, base };
}

function listDir(path: string): string[] | undefined {
  try {
    return statSync(path).isDirectory() ? readdirSync(path) : undefined;
  } catch {
    return undefined;
  }
}

function reportText(r: Report, label: string): string {
  const lines: string[] = [];
  const s = r.summary;
  if (r.ok) {
    const n = s?.narration;
    const narr = !n || n.mode === "none" ? "no narration" : `narration ${n.lines} lines (${n.mode})${n.audio ? " + audio" : ""}, captions ${n.captions ? "on" : "off"}`;
    lines.push(`ok  ${label}  ${s ? `${formatTime(s.duration)} · ${s.actions} actions · ${s.width}x${s.height} @${s.fps} · ${narr}` : ""}`);
  } else lines.push(`refused  ${label}  ${r.errors.length} error${r.errors.length === 1 ? "" : "s"}, ${r.warnings.length} warning${r.warnings.length === 1 ? "" : "s"}`);
  for (const i of [...r.errors, ...r.warnings]) {
    lines.push(`${i.severity === "error" ? "error  " : "warning"} ${i.code}  ${i.message}`);
    if (i.hint) lines.push(`        fix: ${i.hint}`);
  }
  return lines.join("\n");
}

/** Gate, print a refusal if any, and hand back what passed. */
async function gated(p: Parsed, ctx: Ctx, command: string) {
  const r = await check(p.positional[0], p.flags);
  if (!r.report.ok || !r.scene || !r.timeline) {
    emit(ctx, { command, scene: r.label, ...r.report }, () => reportText(r.report, r.label));
    return undefined;
  }
  if (!ctx.json && r.report.warnings.length) ctx.log(reportText(r.report, r.label));
  return r as typeof r & { scene: Scene; timeline: Timeline; dir: string; base: string };
}

/** A moment in the video: a time string, "cue:N", "action:N" (just after it ends) or "end". */
function moment(v: string, tl: Timeline, flag: string): number {
  const last = (Math.ceil(tl.duration * tl.fps) - 1) / tl.fps;
  if (v === "end") return last;
  if (v === "start") return 0;
  const a = /^action:(\d+)$/.exec(v);
  if (a) {
    const b = tl.beats.find((x) => x.index === Number(a[1]));
    if (!b) throw new UsageError(`${flag} ${v}: there is no action ${a[1]} (the scene has ${tl.beats.length})`);
    return Math.min(last, b.t1 + 0.15);
  }
  const t = parseTime(v, tl.cues as Cue[]);
  if (typeof t === "string") throw new UsageError(`${flag} ${v}: ${t}`, 'Use a time ("12.5", "1:05"), "cue:N", "action:N", "start" or "end".');
  if (t > tl.duration) throw new UsageError(`${flag} ${v} is past the end of the video (${formatTime(tl.duration)})`);
  return Math.min(t, last);
}

const outPath = (flags: Parsed["flags"], fallback: string) => {
  const p = resolve(typeof flags.output === "string" ? flags.output : fallback);
  mkdirSync(dirname(p), { recursive: true });
  return p;
};

const STRICT = { strict: { value: false, doc: "Treat warnings as errors." } };
const CAPTIONS = {
  captions: { value: false, doc: "Show the narration as subtitles, whatever the scene says." },
  "no-captions": { value: false, doc: "Hide the subtitles, whatever the scene says." },
};

const COMMANDS: Record<string, Command> = {
  check: {
    usage: "check <scene.json | -> [--strict] [--captions|--no-captions]",
    doc: "Validate a scene. Prints every problem with a fix. Exit 0 when it would render, 1 when refused.",
    flags: { ...CAPTIONS, ...STRICT },
    async run(p, ctx) {
      const r = await check(p.positional[0], p.flags);
      emit(ctx, { command: "check", scene: r.label, ...r.report }, () => reportText(r.report, r.label));
      return r.report.ok ? 0 : 1;
    },
  },

  plan: {
    usage: "plan <scene.json | ->",
    doc: "When every action starts and ends, the narration cues and the camera moves.",
    flags: { ...CAPTIONS, ...STRICT },
    async run(p, ctx) {
      const r = await gated(p, ctx, "plan");
      if (!r) return 1;
      const { scene, timeline: tl } = r;
      const beats = tl.beats.map((b) => {
        const a = scene.actions[b.index] as { text?: string; say?: string };
        return { action: b.index, type: b.type, id: b.id, start: +b.t0.toFixed(2), end: +b.t1.toFixed(2), text: a.text, say: a.say };
      });
      const cues = tl.cues.map((c, n) => ({ n: n + 1, action: c.action, start: +c.start.toFixed(2), end: +c.end.toFixed(2), text: c.text, estimated: c.estimated }));
      const camera = tl.cams.map((c) => ({ start: +c.t0.toFixed(2), end: +c.t1.toFixed(2), zoom: +c.to.zoom.toFixed(2), x: Math.round(c.to.x), y: Math.round(c.to.y) }));
      emit(ctx, { ok: true, command: "plan", scene: r.label, summary: r.report.summary, warnings: r.report.warnings, beats, cues, camera }, () => {
        const lines = beats.map((b) => {
          const what = `${b.type}${b.id ? ` #${b.id}` : ""}${b.text ? ` "${b.text.split("\n")[0].slice(0, 30)}"` : ""}`;
          return `${formatTime(b.start).padStart(7)} - ${formatTime(b.end).padEnd(7)} [${String(b.action).padStart(2)}] ${what}${b.say ? `\n${" ".repeat(24)}say: "${b.say}"` : ""}`;
        });
        lines.push("", `camera moves: ${camera.length ? camera.map((c) => `${formatTime(c.start)}-${formatTime(c.end)} zoom ${c.zoom}`).join(", ") : "none"}`);
        lines.push(`drawing ends ${formatTime(tl.contentEnd)}${tl.cues.length ? ` · narration ends ${formatTime(tl.narrationEnd)}` : ""} · video ${formatTime(tl.duration)}`);
        return lines.join("\n");
      });
      return 0;
    },
  },

  narration: {
    usage: "narration <scene.json | -> [--format txt|srt|vtt|json] [-o file]",
    doc: "Export the say lines for a voice-over: plain script (txt) or timed (srt, vtt, json). Timings are estimates until narration.clips or narration.subtitles give real ones.",
    flags: {
      format: { value: true, doc: "txt, srt, vtt or json (default json with --json, else srt)." },
      output: { value: true, short: "o", doc: "Write to this file instead of stdout." },
      ...STRICT,
    },
    async run(p, ctx) {
      const format = (p.flags.format as string | undefined) ?? (ctx.json ? "json" : "srt");
      if (!["txt", "srt", "vtt", "json"].includes(format)) throw new UsageError(`--format ${format}: use txt, srt, vtt or json`);
      const r = await gated(p, ctx, "narration");
      if (!r) return 1;
      const tl = r.timeline;
      if (!tl.cues.length) throw new UsageError("the scene has no narration: add say lines to its actions");
      const stamp = (t: number, sep: string) => {
        const ms = Math.round(t * 1000);
        const h = Math.floor(ms / 3600000);
        const m = Math.floor(ms / 60000) % 60;
        const s = Math.floor(ms / 1000) % 60;
        return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${sep}${String(ms % 1000).padStart(3, "0")}`;
      };
      const lines = tl.cues.map((c, n) => ({
        n: n + 1,
        action: c.action,
        start: +c.start.toFixed(3),
        end: +c.end.toFixed(3),
        // Time until the next line starts: how long this line may run without holding up the drawing.
        window: +((tl.cues[n + 1]?.start ?? tl.duration) - c.start).toFixed(3),
        text: c.text,
        estimated: c.estimated,
      }));
      let body: string;
      if (format === "txt") body = lines.map((l) => l.text).join("\n") + "\n";
      else if (format === "srt") body = lines.map((l) => `${l.n}\n${stamp(l.start, ",")} --> ${stamp(l.end, ",")}\n${l.text}\n`).join("\n");
      else if (format === "vtt") body = "WEBVTT\n\n" + lines.map((l) => `${stamp(l.start, ".")} --> ${stamp(l.end, ".")}\n${l.text}\n`).join("\n");
      else
        body = JSON.stringify(
          { mode: lines[0].estimated ? "estimated" : "subtitles", wpm: r.scene.narration?.wpm ?? 150, duration: +tl.duration.toFixed(3), offset: r.scene.narration?.offset ?? 0, lines },
          null,
          2,
        );
      if (typeof p.flags.output === "string") {
        const path = outPath(p.flags, "");
        writeFileSync(path, body);
        emit(ctx, { ok: true, command: "narration", output: path, format, lines: lines.length }, () => `wrote ${lines.length} lines to ${path}`);
      } else out(body);
      return 0;
    },
  },

  still: {
    usage: "still <scene.json | -> [--at end|<time>|cue:N|action:N] [-o file.png] [--scale 0.5]",
    doc: "Render one frame, to look at the board without rendering the video.",
    flags: {
      at: { value: true, doc: 'Which moment: "end" (default), a time like "12.5" or "1:05", "cue:N", or "action:N" (just after action N).' },
      output: { value: true, short: "o", doc: "Output image (.png or .jpg). Default <scene>-<time>.png." },
      scale: { value: true, doc: "Scale the image, 0.1 to 2." },
      ...CAPTIONS,
      ...STRICT,
    },
    async run(p, ctx) {
      const scale = num(p.flags, "scale", 0.1, 2);
      const r = await gated(p, ctx, "still");
      if (!r) return 1;
      const t = moment((p.flags.at as string) ?? "end", r.timeline, "--at");
      const output = outPath(p.flags, `${r.base}-${t.toFixed(1).replace(".", "_")}s.png`);
      const { still } = await import("./render");
      const res = await still({ scene: r.scene, seconds: t, output, scale });
      emit(ctx, { ok: true, command: "still", output, time: +t.toFixed(3), frame: res.frame }, () => `wrote ${output} (${formatTime(t)}, frame ${res.frame})`);
      return 0;
    },
  },

  sheet: {
    usage: "sheet <scene.json | -> [--count 9 | --every 5s | --times 2,10,1:05] [--cols 3] [--width 640] [-o file.png]",
    doc: "A contact sheet: a grid of moments, each labelled with its time and the action under way. The quickest way to review a whole scene.",
    flags: {
      count: { value: true, doc: "How many moments, picked at the ends of actions (default 9)." },
      every: { value: true, doc: 'One moment every this long, e.g. "5s".' },
      times: { value: true, doc: 'Exact moments, comma-separated: "2,10,1:05,cue:3,action:7,end".' },
      cols: { value: true, doc: "Columns (default 3)." },
      width: { value: true, doc: "Width of each cell in px (default 640)." },
      output: { value: true, short: "o", doc: "Output image. Default <scene>-sheet.png." },
      ...CAPTIONS,
      ...STRICT,
    },
    async run(p, ctx) {
      const count = num(p.flags, "count", 1, 60, true);
      const cols = num(p.flags, "cols", 1, 10, true) ?? 3;
      const width = num(p.flags, "width", 160, 1920, true) ?? 640;
      const r = await gated(p, ctx, "sheet");
      if (!r) return 1;
      const tl = r.timeline;
      let times: number[];
      if (typeof p.flags.times === "string") times = p.flags.times.split(",").map((s) => moment(s.trim(), tl, "--times"));
      else if (typeof p.flags.every === "string") {
        const step = parseTime(p.flags.every);
        if (typeof step === "string" || step <= 0) throw new UsageError(`--every ${p.flags.every}: give a positive time like "5s"`);
        times = [];
        for (let t = step; t < tl.duration; t += step) times.push(t);
        times.push(moment("end", tl, "--every"));
        if (times.length > 60) throw new UsageError(`--every ${p.flags.every} gives ${times.length} moments; at most 60`, "Use a longer step.");
      } else {
        const ends = tl.beats.filter((b) => b.type !== "pen" && b.type !== "stop").map((b) => Math.min(b.t1 + 0.15, tl.duration - 0.05));
        const n = Math.min(count ?? 9, ends.length + 1);
        const all = [...ends, moment("end", tl, "--count")];
        times = n <= 1 ? [all[all.length - 1]] : Array.from({ length: n }, (_, i) => all[Math.round((i * (all.length - 1)) / (n - 1))]);
      }
      const output = outPath(p.flags, `${r.base}-sheet.png`);
      const { sheet } = await import("./render");
      const res = await sheet({ scene: r.scene, times, cols, cellWidth: width, output });
      emit(ctx, { ok: true, command: "sheet", output, times: times.map((t) => +t.toFixed(2)), width: res.width, height: res.height }, () => `wrote ${output} (${times.length} moments: ${times.map((t) => formatTime(t)).join(", ")})`);
      return 0;
    },
  },

  trace: {
    usage: "trace <picture> [--mode auto|face|lines|edges|fill] [--detail low|medium|high] [--max n] [-o sketch.svg]",
    doc: "Turn a picture (PNG, JPEG, WebP, GIF or SVG) into a simple line sketch: an SVG of strokes to draw with a path action's file. face draws a portrait: the photo's edges around each face, and the face itself from its landmarks as a few clean lines (jaw, brows, eyes, nose, mouth). edges draws what any photo or coloured drawing shows, lines follows the middle of drawn lines, fill traces the outline of solid shapes; auto picks one, face when a photo has a face.",
    flags: {
      mode: { value: true, doc: "auto (default), face, lines, edges or fill." },
      detail: { value: true, doc: "low, medium (default) or high: how much of the picture the sketch keeps." },
      max: { value: true, doc: "At most this many strokes, the longest ones. Default: 60, 140 or 280 by detail." },
      output: { value: true, short: "o", doc: "Output SVG. Default <picture>-sketch.svg." },
    },
    async run(p, ctx) {
      const arg = p.positional[0];
      if (!arg) throw new UsageError("which picture? give the path of a PNG, JPEG, WebP, GIF or SVG file");
      const path = resolve(arg);
      if (!existsSync(path)) throw new UsageError(`no such file: ${arg}`);
      const mode = (p.flags.mode as string) ?? "auto";
      if (!["auto", "face", "lines", "edges", "fill"].includes(mode)) throw new UsageError(`--mode ${mode}: use auto, face, lines, edges or fill`);
      const detail = ((p.flags.detail as string) ?? "medium") as Detail;
      if (!(detail in DETAIL)) throw new UsageError(`--detail ${detail}: use low, medium or high`);
      const max = num(p.flags, "max", 1, MAX_PIECES, true);
      const buf = readFileSync(path);
      const size = imageSize(buf);
      if (!size) throw new UsageError(`${arg} is not a PNG, JPEG, WebP, GIF or SVG file, or its size cannot be read`);
      const k = DETAIL[detail].size / Math.max(size.w, size.h);
      const [w, h] = [size.w, size.h].map((v) => Math.max(2, Math.round((v * k) / 2) * 2));
      const types: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml" };
      const type = types[extname(path).toLowerCase()] ?? (buf.toString("utf8", 0, 512).includes("<svg") ? "image/svg+xml" : "image/png");
      const tmp = mkdtempSync(join(tmpdir(), "whiteboard-trace-"));
      try {
        ctx.log(`reading ${basename(path)} at ${w}x${h}`);
        const { picture } = await import("./render");
        await picture({ src: `data:${type};base64,${buf.toString("base64")}`, width: w, height: h, output: join(tmp, "picture.png") });
        const gray = decodePng(readFileSync(join(tmp, "picture.png")));
        let used = mode === "auto" ? guessMode(gray) : (mode as Mode);
        let faces: Pt[][] = [];
        if (used === "face" || (mode === "auto" && used === "edges")) {
          // A separate file, so commands that never trace do not parse TensorFlow.js.
          const { detectFaces } = await import(new URL("./face.mjs", import.meta.url).href);
          faces = ((await detectFaces(rgbBytes(gray), gray.w, gray.h)) as { pts: Pt[] }[]).map((f) => f.pts);
          if (faces.length) used = "face";
          else if (used === "face") throw new RuntimeError(`found no face in ${arg}`, "Use --mode edges, or a picture where the face is bigger and seen from the front.");
        }
        const strokes = sketch(gray, used, detail, max, faces);
        if (!strokes.length) throw new RuntimeError(`found no lines in ${arg}`, "Try another --mode, or a picture with more contrast.");
        const output = outPath(p.flags, join(dirname(path), `${basename(path, extname(path))}-sketch.svg`));
        const d = (pts: number[][]) => "M" + pts.map((q) => `${+q[0].toFixed(1)} ${+q[1].toFixed(1)}`).join(" L");
        writeFileSync(output, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">\n${strokes.map((s) => `<path d="${d(s)}" fill="none" stroke="black"/>`).join("\n")}\n</svg>\n`);
        const length = strokes.reduce((t, s) => t + s.reduce((u, q, i) => (i ? u + Math.hypot(q[0] - s[i - 1][0], q[1] - s[i - 1][1]) : 0), 0), 0);
        emit(ctx, { ok: true, command: "trace", output, mode: used, detail, faces: faces.length, strokes: strokes.length, width: w, height: h, length: Math.round(length) }, () =>
          [
            `wrote ${output} (${used}${faces.length > 1 ? ` x${faces.length}` : ""}, ${strokes.length} strokes, ${w}x${h})`,
            `  draw it: {"type": "path", "file": "${basename(output)}", "x": 0, "y": 0, "w": ${w}}`,
            `  at w ${w} the hand needs about ${Math.round(length / 1300 + strokes.length * 0.25)} s; set dur to fit it to the narration`,
          ].join("\n"),
        );
      } finally {
        if (process.env.WHITEBOARD_DEBUG) ctx.log(`kept ${tmp}`);
        else rmSync(tmp, { recursive: true, force: true });
      }
      return 0;
    },
  },

  render: {
    usage: "render <scene.json | -> [-o out.mp4] [--no-sound] [--captions|--no-captions] [--from t] [--to t] [--crf 18] [--concurrency n]",
    doc: "Gate the scene, then render it to H.264 MP4 with marker sounds and the voice-over, if any.",
    flags: {
      output: { value: true, short: "o", doc: "Output video. Default <scene>.mp4." },
      "no-sound": { value: false, doc: "No marker sounds (the voice-over, if any, is still mixed in)." },
      from: { value: true, doc: "Render from this moment (time, cue:N, action:N)." },
      to: { value: true, doc: "Render up to this moment." },
      crf: { value: true, doc: "Quality, 1 (best) to 51; default 18." },
      concurrency: { value: true, doc: "Frames rendered in parallel (default: half the cores, at most 8)." },
      ...CAPTIONS,
      ...STRICT,
    },
    async run(p, ctx) {
      const crf = num(p.flags, "crf", 1, 51, true);
      const concurrency = num(p.flags, "concurrency", 1, 32, true);
      const r = await gated(p, ctx, "render");
      if (!r) return 1;
      const tl = r.timeline;
      const total = Math.ceil(tl.duration * tl.fps);
      let frameRange: [number, number] | undefined;
      if (p.flags.from !== undefined || p.flags.to !== undefined) {
        const a = p.flags.from ? moment(p.flags.from as string, tl, "--from") : 0;
        const b = p.flags.to ? moment(p.flags.to as string, tl, "--to") : tl.duration;
        const f0 = Math.round(a * tl.fps);
        const f1 = Math.min(total - 1, Math.round(b * tl.fps));
        if (f1 <= f0) throw new UsageError("--to must come after --from");
        frameRange = [f0, f1];
      }
      const output = outPath(p.flags, `${r.base}.mp4`);
      const n = r.scene.narration;
      let voices: { path: string; start: number }[] = [];
      if (n?.audio) voices = [{ path: resolve(r.dir, n.audio), start: n.offset ?? 0 }];
      else if (n?.clips) {
        const { byLine } = numberClips(listDir(resolve(r.dir, n.clips)) ?? []);
        const lines = tl.cues.filter((c) => c.action !== undefined);
        voices = lines.map((c, k) => ({ path: resolve(r.dir, clipPath(n.clips!, byLine.get(k + 1)!)), start: c.start }));
      }
      const { video } = await import("./render");
      const t0 = Date.now();
      const res = await video({ scene: r.scene, output, sound: p.flags["no-sound"] !== true, crf, concurrency, frameRange, voices, log: ctx.log });
      const secs = (Date.now() - t0) / 1000;
      emit(
        ctx,
        { ok: true, command: "render", output, bytes: sizeOf(output), duration: +res.seconds.toFixed(3), frames: res.frames, fps: res.fps, width: res.width, height: res.height, renderSeconds: +secs.toFixed(1), captions: tl.captions, voiceClips: voices.length, warnings: r.report.warnings },
        () => `wrote ${output} (${formatTime(res.seconds)}, ${res.width}x${res.height} @${res.fps}, ${(sizeOf(output) / 1e6).toFixed(1)} MB, rendered in ${secs.toFixed(0)} s)`,
      );
      return 0;
    },
  },

  spec: {
    usage: "spec [action]",
    doc: "The scene format: every field, its type, range and default, the narration workflow and the gate's codes.",
    flags: {},
    async run(p, ctx) {
      const only = p.positional[0];
      if (only) {
        const text = specText(only);
        if (!text) throw new UsageError(`no action "${only}"`, suggest(only, Object.keys(specJson().actions)) ? `did you mean "${suggest(only, Object.keys(specJson().actions))}"?` : undefined);
        emit(ctx, { action: only, ...specJson().actions[only] }, () => text);
      } else emit(ctx, specJson(), () => specText());
      return 0;
    },
  },

  fonts: {
    usage: "fonts",
    doc: "Installed handwriting fonts (single-stroke, so the marker traces them).",
    flags: {},
    async run(_p, ctx) {
      const list = Object.entries(FONTS).map(([name, f]) => ({
        name,
        glyphs: Object.keys(f.glyphs).length,
        license: name.startsWith("EMS") ? "SIL OFL 1.1" : "public domain (Hershey)",
        default: name === "EMSTech",
      }));
      emit(ctx, list, () => list.map((f) => `${f.name.padEnd(24)}${String(f.glyphs).padStart(4)} glyphs  ${f.license}${f.default ? "  (default)" : ""}`).join("\n"));
      return 0;
    },
  },

  example: {
    usage: "example [ai-agent | narrated | peta]",
    doc: "Print an example scene to start from. narrated: say lines, captions, annotate, pen, path, stop. peta: a map as a reusable shape, with pins and a route.",
    flags: {},
    async run(p) {
      const name = p.positional[0] ?? "ai-agent";
      const ex = EXAMPLES[name];
      if (!ex) throw new UsageError(`no example "${name}"`, `Examples: ${Object.keys(EXAMPLES).join(", ")}.`);
      out(JSON.stringify(ex, null, 2));
      return 0;
    },
  },

  setup: {
    usage: "setup",
    doc: "Get rendering ready: use the Remotion already on this machine, or install the pinned one, then have Remotion download Chrome headless shell.",
    flags: {},
    async run(_p, ctx) {
      const found = findRemotion();
      for (const s of found.skipped) ctx.log(`skipping the Remotion at ${s.dir}: ${s.reason}`);
      let rm = found.remotion;
      let chrome: string | undefined;
      if (rm) {
        ctx.log(`trying Remotion ${rm.version} from ${rm.dir}`);
        const t = await trial(rm, ctx);
        if ("failure" in t) {
          ctx.log(`it cannot render whiteboard's site: ${t.failure}`);
          rm = undefined;
        } else chrome = t.chrome;
      }
      if (!rm || !chrome) {
        rm = installRemotion(ctx.log);
        const t = await trial(rm, ctx);
        if ("failure" in t) throw new RuntimeError(`Remotion ${rm.version} was installed but cannot render: ${t.failure}`);
        chrome = t.chrome;
      }
      markReady(rm, chrome);
      emit(ctx, { ok: true, remotion: describe(rm), chrome }, () => [`ready`, `  remotion  ${rm.version} (${rm.source}) ${rm.dir}`, `  chrome    ${chrome}`].join("\n"));
      return 0;
    },
  },

  version: {
    usage: "version",
    doc: "Version, and whether rendering is ready: the Remotion it would use and whether Chrome is downloaded. Changes nothing.",
    flags: {},
    async run(_p, ctx) {
      const found = findRemotion();
      const rm = found.remotion;
      const chrome = rm && readyChrome(rm);
      const ready = Boolean(rm && chrome);
      emit(ctx, { version: VERSION_STR, node: process.version, ready, remotion: rm ? describe(rm) : null, chrome: chrome ?? null, pinned: pinnedVersion(), skipped: found.skipped }, () =>
        [
          `whiteboard ${VERSION_STR} · node ${process.version}`,
          ...found.skipped.map((k) => `  skipped   ${k.dir}: ${k.reason}`),
          `  remotion  ${rm ? `${rm.version} (${rm.source}) ${rm.dir}` : `none found; setup installs ${pinnedVersion()}`}`,
          `  chrome    ${chrome ?? "not downloaded; setup has Remotion download it"}`,
          ready ? "ready to render" : "run `whiteboard setup` before rendering",
        ].join("\n"),
      );
      return 0;
    },
  },
};

const describe = (rm: Remotion) => ({ version: rm.version, source: rm.source, dir: rm.dir });

// Renders one small frame.
async function trial(rm: Remotion, ctx: Ctx): Promise<{ chrome: string } | { failure: string }> {
  const dir = mkdtempSync(join(tmpdir(), "whiteboard-setup-"));
  try {
    const chrome = await ensureChrome(rm, ctx.log);
    const { scene } = gate({ actions: [{ type: "write", text: "ok", x: 0, y: 0, size: 120 }] });
    const { still } = await import("./render");
    await still({ scene: scene!, seconds: 0, output: join(dir, "trial.png"), scale: 0.25, use: { remotion: rm, chrome } });
    return { chrome };
  } catch (e) {
    return { failure: (e as Error).message.split("\n")[0] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const GLOBAL: FlagSpec = {
  json: { value: false, doc: "Machine-readable output on stdout." },
  quiet: { value: false, short: "q", doc: "No progress messages on stderr." },
  help: { value: false, short: "h", doc: "Help for a command." },
};

function help(cmd?: string): string {
  if (cmd && COMMANDS[cmd]) {
    const c = COMMANDS[cmd];
    const flags = { ...c.flags, ...GLOBAL };
    return [`whiteboard ${c.usage}`, "", c.doc, "", "Options:", ...Object.entries(flags).map(([k, f]) => `  ${(f.short ? `-${f.short}, ` : "    ") + `--${k}`.padEnd(16)} ${f.doc}`)].join("\n");
  }
  return [
    `whiteboard ${VERSION_STR}: whiteboard videos from a scene file, with a gate that refuses scenes that would come out wrong.`,
    "",
    "Usage: whiteboard <command> [options]",
    "",
    ...Object.entries(COMMANDS).map(([k, c]) => `  ${k.padEnd(10)} ${c.doc}`),
    "",
    "Global options: --json (machine-readable stdout), -q/--quiet, -h/--help.",
    "Exit codes: 0 ok, 1 refused by the gate, 2 usage error, 3 runtime error.",
    "",
    "Start: whiteboard example > scene.json && whiteboard check scene.json && whiteboard render scene.json",
    "Format: whiteboard spec",
  ].join("\n");
}

async function main(argv: string[]): Promise<number> {
  const node = Number(process.versions.node.split(".")[0]);
  if (node < 18) {
    process.stderr.write(`whiteboard: needs Node.js 18 or newer; this is ${process.version}\n`);
    return 3;
  }
  const json = argv.includes("--json");
  const quiet = argv.includes("--quiet") || argv.includes("-q");
  const ctx: Ctx = { json, quiet, log: (s) => (quiet ? undefined : process.stderr.write(s + "\n")) };
  try {
    const [name, ...rest] = argv;
    if (!name || name === "help" || name === "--help" || name === "-h") {
      out(help(rest[0]));
      return 0;
    }
    if (name === "--version" || name === "-v") return COMMANDS.version.run({ positional: [], flags: {} }, ctx);
    const cmd = COMMANDS[name];
    if (!cmd) {
      const s = suggest(name, Object.keys(COMMANDS));
      throw new UsageError(`unknown command "${name}"`, s ? `did you mean "${s}"?` : `Commands: ${Object.keys(COMMANDS).join(", ")}.`);
    }
    const p = parse(rest, { ...cmd.flags, ...GLOBAL });
    if (p.flags.help) {
      out(help(name));
      return 0;
    }
    if (p.flags.captions && p.flags["no-captions"]) throw new UsageError("--captions and --no-captions contradict each other");
    return await cmd.run(p, ctx);
  } catch (e) {
    const kind = e instanceof UsageError ? "usage" : "runtime";
    const err = e as Error & { hint?: string };
    if (json) out(JSON.stringify({ ok: false, error: { kind, message: err.message, hint: err.hint } }, null, 2));
    else {
      process.stderr.write(`whiteboard: ${err.message}\n`);
      if (err.hint) process.stderr.write(`  ${err.hint}\n`);
      if (kind === "usage" && !err.hint) process.stderr.write("  Run `whiteboard help` for usage.\n");
      if (!(e instanceof UsageError) && !(e instanceof RuntimeError) && process.env.WHITEBOARD_DEBUG) process.stderr.write(`${err.stack}\n`);
    }
    return kind === "usage" ? 2 : 3;
  }
}

process.exit(await main(process.argv.slice(2)));
