// The gate: a scene is rendered only if it passes. Every refusal names the action, the
// field and a concrete fix, because the reader is usually an agent that will retry.
import { containsPt, strokesTouch, textGap } from "./collide";
import { ARABIC_MARKS, FONTS, canWrite } from "./font";
import { Rect, boundsOf, center, grow } from "./geometry";
import { alignSays, numberClips } from "./narration";
import {
  ACTIONS,
  ACTION_ALIASES,
  AUDIO_EXTS,
  COLORS,
  Field,
  ID_PATTERN,
  LONG_DURATION,
  MAX_PIECES,
  MAX_ACTIONS,
  MAX_DURATION,
  NARRATION,
  SHAPE_EXTS,
  STYLE,
  SUBTITLE_EXTS,
  TOP,
  VIDEO,
} from "./spec";
import { THEMES, contrast, inkOf } from "./theme";
import { Cue, formatTime, parseSubtitles, parseTime } from "./time";
import { Pt } from "./geometry";
import { Action, DEFAULT_STYLE, DEFAULT_VIDEO, Element, Narration, Scene, ShapeDef, Timeline, compile, placePath } from "./timeline";
import { flattenPath, geojsonToPolys, polysToD, precisionFor, simplify, svgToPolys } from "./vector";

export type Issue = {
  code: string;
  severity: "error" | "warning";
  message: string;
  path?: string;
  action?: number;
  hint?: string;
};

export type Summary = {
  duration: number;
  /** When the last drawing, move or gesture ends. */
  contentEnd: number;
  actions: number;
  strokes: number;
  width: number;
  height: number;
  fps: number;
  narration: { mode: "none" | "estimated" | "durations" | "clips" | "subtitles"; lines: number; cues: number; captions: boolean; end: number; audio: boolean };
};

export type Report = { ok: boolean; errors: Issue[]; warnings: Issue[]; summary?: Summary };

/** File access for narration.subtitles and narration.audio, paths relative to the scene. */
export type Loader = {
  /** The file's text, or undefined when it does not exist. */
  readText(path: string): string | undefined;
  /** Seconds of audio; undefined when the file does not exist, NaN when it cannot be read. */
  audioSeconds(path: string): number | undefined;
  /** File names in a folder, or undefined when it does not exist. */
  listDir(path: string): string[] | undefined;
};

/** The path the gate asks the loader for: clip `name` inside narration.clips. */
export const clipPath = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, "")}/${name}`;

export type GateOptions = { strict?: boolean; loader?: Loader };

/** On success, scene is the normalized scene (subtitles read into cues, audio duration filled in). */
export type GateResult = { report: Report; scene?: Scene; timeline?: Timeline };

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

function closest(word: string, options: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestD = Infinity;
  for (const o of options) {
    const d = editDistance(word.toLowerCase(), o.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = o;
    }
  }
  return best !== undefined && bestD <= Math.max(2, Math.floor(word.length / 3)) ? best : undefined;
}

const didYouMean = (word: string, options: Iterable<string>) => {
  const c = closest(word, options);
  return c ? `did you mean "${c}"?` : undefined;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isPoint = (v: unknown): v is Pt => Array.isArray(v) && v.length === 2 && v.every(isNum);
const show = (v: unknown) => (typeof v === "string" ? `"${v.length > 60 ? v.slice(0, 57) + "..." : v}"` : JSON.stringify(v));
const extOf = (p: string) => (/\.[^./\\]+$/.exec(p)?.[0] ?? "").toLowerCase();
const clip = (s: string, n = 48) => (s.length > n ? s.slice(0, n - 3) + "..." : s);

const GLYPH_SWAPS: Record<string, string> = {
  "•": "-", "·": "-", "→": "->", "←": "<-", "⇒": "=>", "…": "...", "’": "'", "‘": "'", "„": '"',
  "×": "x", "✓": "(use a check action)", "✔": "(use a check action)", "\t": " ",
};

const DRAWING = new Set(["write", "rect", "ellipse", "line", "path", "arrow", "underline", "circle", "check", "annotate"]);

/** Problems with SVG path data, or undefined when it can be drawn. */
function pathProblem(d: string): string | undefined {
  try {
    const polys = flattenPath(d);
    if (polys.length === 0) return "it draws nothing (no subpath with two or more points)";
  } catch (e) {
    return (e as Error).message;
  }
  return undefined;
}

const MAX_FILE = 30 * 1024 * 1024;

/** A shape file (SVG or GeoJSON) as polylines in its own units. */
function readShapeFile(path: string, loader: Loader): { polys?: Pt[][]; problem?: string; missing?: boolean; skipped?: string[] } {
  const text = loader.readText(path);
  if (text === undefined) return { missing: true };
  if (text.length > MAX_FILE) return { problem: `it is ${(text.length / 1e6).toFixed(0)} MB; at most ${MAX_FILE / 1024 / 1024} MB` };
  const r = extOf(path) === ".svg" ? svgToPolys(text) : geojsonToPolys(text);
  if (!r.polys.length) return { problem: r.problems[0] ?? "it has nothing to draw" };
  if (r.problems.length) return { problem: r.problems.join("; ") };
  return { polys: r.polys, skipped: "skipped" in r ? (r.skipped as string[]) : [] };
}

/** Compact path data for polylines, thinned to `tol` source units. */
function toD(polys: Pt[][], tol: number): string {
  const thin = polys.map((p) => simplify(p, tol)).filter((p) => p.length > 1);
  return polysToD(thin, precisionFor(thin));
}

export function gate(input: unknown, opts: GateOptions = {}): GateResult {
  const issues: Issue[] = [];
  const err = (code: string, message: string, extra: Partial<Issue> = {}) => issues.push({ code, severity: "error", message, ...extra });
  const warn = (code: string, message: string, extra: Partial<Issue> = {}) =>
    issues.push({ code, severity: opts.strict ? "error" : "warning", message, ...extra });
  const failed = () => issues.some((i) => i.severity === "error");

  const finish = (scene?: Scene, timeline?: Timeline): GateResult => {
    const errors = issues.filter((i) => i.severity === "error");
    const warnings = issues.filter((i) => i.severity === "warning");
    const report: Report = { ok: errors.length === 0, errors, warnings };
    if (timeline && scene) {
      const says = scene.actions.filter((a) => a.say).length;
      const cues = scene.narration?.cues?.length ?? 0;
      report.summary = {
        duration: +timeline.duration.toFixed(2),
        contentEnd: +timeline.contentEnd.toFixed(2),
        actions: scene.actions.length,
        strokes: timeline.strokes.length,
        width: timeline.width,
        height: timeline.height,
        fps: timeline.fps,
        narration: {
          mode: cues ? "subtitles" : scene.narration?.clips ? "clips" : scene.narration?.lineDurations ? "durations" : says ? "estimated" : "none",
          lines: says,
          cues: timeline.cues.length,
          captions: timeline.captions,
          end: +timeline.narrationEnd.toFixed(2),
          audio: !!(scene.narration?.audio || scene.narration?.clips),
        },
      };
    }
    return { report, scene: report.ok ? scene : undefined, timeline: report.ok ? timeline : undefined };
  };

  // Shape of the document
  if (!isObj(input)) {
    err("scene.not_object", 'The scene must be a JSON object with an "actions" array.', { hint: "Start from `whiteboard example`." });
    return finish();
  }
  for (const k of Object.keys(input))
    if (!(k in TOP)) err("field.unknown", `Unknown top-level field "${k}".`, { path: k, hint: didYouMean(k, Object.keys(TOP)) ?? `Allowed: ${Object.keys(TOP).join(", ")}.` });

  // Cues are known once narration is read; time fields that say "cue:N" look them up.
  let cues: Cue[] = [];

  const checkField = (value: unknown, f: Field, path: string, action?: number) => {
    const bad = (expected: string, hint?: string) => err("field.type", `${path} must be ${expected}, got ${show(value)}.`, { path, action, hint });
    switch (f.t) {
      case "number":
        if (!isNum(value)) return bad("a number");
        if (f.int && !Number.isInteger(value)) return bad("a whole number");
        if (f.even && value % 2 !== 0) return bad("an even number", "Video encoders need even frame sizes.");
        if (value < f.min || value > f.max) return err("field.range", `${path} is ${value}; allowed ${f.min} to ${f.max}.`, { path, action, hint: f.doc });
        return;
      case "string":
        if (typeof value !== "string") return bad("a string");
        if (value.trim().length < f.min) return err("text.empty", `${path} is empty.`, { path, action });
        if (value.length > f.max)
          return err("field.range", `${path} is ${value.length} characters; at most ${f.max}.`, {
            path,
            action,
            hint: path.endsWith(".say") ? "Split the line across the actions it talks about." : "Split it into several actions.",
          });
        return;
      case "boolean":
        if (typeof value !== "boolean") return bad("true or false");
        return;
      case "enum":
        if (typeof value !== "string" || !f.values.includes(value))
          return err("field.enum", `${path} is ${show(value)}; use one of ${f.values.join(", ")}.`, { path, action, hint: typeof value === "string" ? didYouMean(value, f.values) : undefined });
        return;
      case "point":
        if (!isPoint(value)) return bad("a point [x, y]");
        if (Math.abs(value[0]) > 8000 || Math.abs(value[1]) > 8000) err("field.range", `${path} is off the board (|x|, |y| ≤ 8000).`, { path, action });
        return;
      case "ref":
      case "id":
        if (typeof value !== "string" || !ID_PATTERN.test(value)) return bad("an id (letters, digits, - and _, starting with a letter)");
        return;
      case "target":
        if (!(typeof value === "string" && ID_PATTERN.test(value)) && !isPoint(value)) return bad("an earlier id or a point [x, y]");
        return;
      case "color":
        if (typeof value !== "string" || !((COLORS as readonly string[]).includes(value) || /^#[0-9a-fA-F]{6}$/.test(value)))
          return err("color.invalid", `${path} is ${show(value)}; use ${COLORS.join(", ")} or #rrggbb.`, { path, action, hint: typeof value === "string" ? didYouMean(value, COLORS) : undefined });
        return;
      case "font":
        if (typeof value !== "string" || !(value in FONTS))
          return err("font.unknown", `${path} is ${show(value)}, which is not an installed font.`, {
            path,
            action,
            hint: (typeof value === "string" && didYouMean(value, Object.keys(FONTS))) || "Run `whiteboard fonts` for the list.",
          });
        return;
      case "focus":
        if (value === "all") return;
        if (Array.isArray(value)) {
          if (value.length === 0 || !value.every((v) => typeof v === "string")) return bad('"all", a non-empty list of ids, or {x, y, w, h}');
          return;
        }
        if (isObj(value) && ["x", "y", "w", "h"].every((k) => isNum(value[k])) && Object.keys(value).length === 4) return;
        return bad('"all", a list of ids, or {x, y, w, h}');
      case "time": {
        const r = parseTime(value, f.cues ? cues : undefined);
        if (typeof r === "string") {
          const isCue = typeof value === "string" && /^\s*cue:/i.test(value);
          return err(isCue ? "time.cue_unknown" : "time.invalid", `${path}: ${r}.`, {
            path,
            action,
            hint: isCue
              ? cues.length
                ? `Cues run from cue:1 to cue:${cues.length}.`
                : "cue:N needs real timings (narration.subtitles). Without them, put the line on the action as say and the timing follows it."
              : f.doc,
          });
        }
        if (r < 0 || r > f.max) return err("field.range", `${path} is ${formatTime(r)}; allowed 0:00.0 to ${formatTime(f.max)}.`, { path, action, hint: f.doc });
        return;
      }
      case "svgpath": {
        if (typeof value !== "string" || !value.trim()) return bad("SVG path data (a string)");
        if (value.length > 20000) return err("field.range", `${path} is ${value.length} characters; at most 20000.`, { path, action, hint: "Simplify the path." });
        const p = pathProblem(value);
        if (p) err("path.invalid", `${path} cannot be drawn: ${p}.`, { path, action, hint: 'Use absolute or relative commands M L H V C S Q T A Z, e.g. "M0 0 L100 0".' });
        return;
      }
      case "file": {
        if (typeof value !== "string" || !value.trim()) return bad("a file path (a string)");
        const exts = f.kind === "subtitles" ? SUBTITLE_EXTS : f.kind === "audio" ? AUDIO_EXTS : SHAPE_EXTS;
        if (!exts.includes(extOf(value)))
          err(f.kind === "shape" ? "path.invalid" : "narration.file_type", `${path} is ${show(value)}; a ${f.kind} file must be ${exts.join(", ")}.`, {
            path,
            action,
            hint:
              f.kind === "subtitles"
                ? "Convert it to SRT, or pass the cues inline as narration.cues."
                : f.kind === "audio"
                  ? "Convert it with ffmpeg first."
                  : "Export the shape as SVG, or the map as GeoJSON.",
          });
        return;
      }
      case "dir":
        if (typeof value !== "string" || !value.trim()) return bad("a folder path (a string)");
        return;
      case "shape": {
        if (typeof value !== "string") return bad("a shape name");
        const names = isObj(input.shapes) ? Object.keys(input.shapes) : [];
        if (!names.includes(value))
          return err("shape.unknown", `${path} is "${value}", which is not in the scene's shapes.`, {
            path,
            action,
            hint: didYouMean(value, names) ?? (names.length ? `Shapes: ${names.join(", ")}.` : 'Add it under the top-level "shapes".'),
          });
        return;
      }
      case "durations":
        if (!Array.isArray(value) || !value.every((v) => isNum(v) && v > 0 && v <= 600)) return bad("a list of seconds, each above 0 and at most 600");
        return;
      case "cues": {
        if (!Array.isArray(value)) return bad("a list of {start, end, text}");
        if (value.length > 5000) return err("field.range", `${path} has ${value.length} cues; at most 5000.`, { path });
        value.forEach((c, i) => {
          const cp = `${path}[${i}]`;
          if (!isObj(c) || !isNum(c.start) || !isNum(c.end) || typeof c.text !== "string")
            return err("field.type", `${cp} must be {start, end, text} with times in seconds.`, { path: cp });
          for (const k of Object.keys(c)) if (!["start", "end", "text"].includes(k)) err("field.unknown", `Unknown field ${cp}.${k}.`, { path: `${cp}.${k}` });
          if (c.start < 0 || c.end <= c.start) err("field.range", `${cp} runs from ${c.start} to ${c.end}; end must come after start.`, { path: cp });
          if (!c.text.trim()) err("text.empty", `${cp}.text is empty.`, { path: `${cp}.text` });
        });
        return;
      }
    }
  };

  const checkObject = (obj: unknown, fields: Record<string, Field>, path: string) => {
    if (obj === undefined) return;
    if (!isObj(obj)) return err("field.type", `${path} must be an object.`, { path });
    for (const [k, v] of Object.entries(obj)) {
      if (!(k in fields)) err("field.unknown", `Unknown field ${path}.${k}.`, { path: `${path}.${k}`, hint: didYouMean(k, Object.keys(fields)) ?? `Allowed: ${Object.keys(fields).join(", ")}.` });
      else checkField(v, fields[k], `${path}.${k}`);
    }
  };
  checkObject(input.style, STYLE, "style");
  checkObject(input.narration, NARRATION, "narration");

  // Narration files: read subtitles into cues, measure the audio
  const narration: Narration | undefined = isObj(input.narration) ? { ...(input.narration as Narration) } : undefined;
  if (narration && !failed()) {
    const timings = (["clips", "subtitles", "cues"] as const).filter((k) => narration[k] !== undefined);
    if (timings.length > 1)
      err("narration.both", `narration has both ${timings.join(" and ")}.`, {
        path: "narration",
        hint: "Keep one: clips (one audio file per say line), subtitles (one voice-over with its SRT) or cues (inline timings).",
      });
    else if (narration.clips !== undefined && narration.audio !== undefined)
      err("narration.both", "narration has both clips and audio.", { path: "narration", hint: "The clips are the voice-over; drop audio." });
    else if (narration.subtitles !== undefined) {
      if (!opts.loader)
        warn("narration.no_loader", `narration.subtitles "${narration.subtitles}" was not read here.`, { path: "narration.subtitles", hint: "Check the scene with `whiteboard check` so the file is read." });
      else {
        const text = opts.loader.readText(narration.subtitles);
        if (text === undefined)
          err("narration.file_missing", `narration.subtitles: "${narration.subtitles}" does not exist.`, { path: "narration.subtitles", hint: "Paths are relative to the scene file." });
        else {
          const parsed = parseSubtitles(text);
          for (const p of parsed.problems.slice(0, 10)) err("narration.parse_error", `${narration.subtitles}: ${p}.`, { path: "narration.subtitles" });
          if (parsed.problems.length > 10) err("narration.parse_error", `${narration.subtitles}: ${parsed.problems.length - 10} more problems.`, { path: "narration.subtitles" });
          narration.cues = parsed.cues;
        }
      }
    }
    if (narration.audio !== undefined) {
      if (!opts.loader)
        warn("narration.no_loader", `narration.audio "${narration.audio}" was not measured here.`, { path: "narration.audio", hint: "Check the scene with `whiteboard check` so the file is read." });
      else {
        const secs = opts.loader.audioSeconds(narration.audio);
        if (secs === undefined)
          err("narration.file_missing", `narration.audio: "${narration.audio}" does not exist.`, { path: "narration.audio", hint: "Paths are relative to the scene file." });
        else if (Number.isNaN(secs)) err("narration.file_type", `narration.audio: "${narration.audio}" is not audio whiteboard can read.`, { path: "narration.audio", hint: "Convert it to 16-bit PCM WAV, e.g. ffmpeg -i in.m4a -c:a pcm_s16le out.wav." });
        else if (narration.duration === undefined) narration.duration = +secs.toFixed(3);
      }
    }
    cues = (narration.cues ?? []).map((c) => ({ ...c, start: c.start + (narration.offset ?? 0), end: c.end + (narration.offset ?? 0) }));
    const sorted = [...(narration.cues ?? [])].sort((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i++)
      if (sorted[i].start < sorted[i - 1].end - 0.05) {
        warn("narration.overlap", `Subtitle cues "${clip(sorted[i - 1].text, 30)}" and "${clip(sorted[i].text, 30)}" overlap at ${formatTime(sorted[i].start)}.`, { path: "narration" });
        break;
      }
  }

  checkObject(input.video, VIDEO, "video");

  // Shapes: inline path data, or files read into path data now.
  const shapes: Record<string, ShapeDef> = {};
  if (input.shapes !== undefined) {
    if (!isObj(input.shapes)) err("field.type", 'shapes must be an object: { "name": "M0 0 L10 10" } or { "name": { "file": "map.svg" } }.', { path: "shapes" });
    else
      for (const [name, def] of Object.entries(input.shapes)) {
        const p = `shapes.${name}`;
        if (!ID_PATTERN.test(name)) {
          err("field.type", `${p}: shape names use letters, digits, - and _, starting with a letter.`, { path: p });
          continue;
        }
        if (typeof def === "string") {
          checkField(def, ACTIONS.path.fields.d, p);
          shapes[name] = def;
          continue;
        }
        if (!isObj(def) || Object.keys(def).length !== 1 || !(typeof def.d === "string" || typeof def.file === "string")) {
          err("field.type", `${p} must be path data, {"d": "..."} or {"file": "shape.svg"}.`, { path: p });
          continue;
        }
        if (typeof def.d === "string") {
          checkField(def.d, ACTIONS.path.fields.d, `${p}.d`);
          shapes[name] = def.d;
          continue;
        }
        const file = def.file as string;
        checkField(file, ACTIONS.path.fields.file, `${p}.file`);
        if (failed()) continue;
        if (!opts.loader) {
          warn("narration.no_loader", `${p}.file "${file}" was not read here.`, { path: `${p}.file`, hint: "Check the scene with `whiteboard check` so the file is read." });
          continue;
        }
        const r = readShapeFile(file, opts.loader);
        if (r.missing) err("path.file_missing", `${p}.file: "${file}" does not exist.`, { path: `${p}.file`, hint: "Paths are relative to the scene file." });
        else if (r.problem) err("path.invalid", `${p}.file: "${file}" cannot be drawn: ${r.problem}.`, { path: `${p}.file` });
        else {
          if (r.skipped?.length) warn("path.skipped", `${p}.file: ${r.skipped.map((t) => `<${t}>`).join(", ")} in "${file}" cannot be drawn and were left out.`, { path: `${p}.file` });
          const b = boundsOf(r.polys!);
          shapes[name] = { d: toD(r.polys!, Math.hypot(b.w, b.h) / 20000) };
        }
      }
  }

  const actions = input.actions;
  if (!Array.isArray(actions) || actions.length === 0) {
    err("scene.no_actions", 'The scene needs a non-empty "actions" array.', { path: "actions" });
    return finish();
  }
  if (actions.length > MAX_ACTIONS) err("scene.too_many_actions", `${actions.length} actions; at most ${MAX_ACTIONS}. Split the video.`, { path: "actions" });

  // Every action against its spec
  actions.forEach((a, i) => {
    const p = `actions[${i}]`;
    if (!isObj(a)) return err("field.type", `${p} must be an object.`, { path: p, action: i });
    const type = a.type;
    const spec = typeof type === "string" ? ACTIONS[type] : undefined;
    if (!spec) {
      const alias = typeof type === "string" ? ACTION_ALIASES[type.toLowerCase()] : undefined;
      return err("action.unknown_type", `${p}.type is ${show(type)}.`, {
        path: `${p}.type`,
        action: i,
        hint: alias ? `Use "${alias}".` : (typeof type === "string" && didYouMean(type, Object.keys(ACTIONS))) || `Use one of ${Object.keys(ACTIONS).join(", ")}.`,
      });
    }
    for (const [k, v] of Object.entries(a)) {
      if (k === "type") continue;
      const f = spec.fields[k];
      if (!f) err("field.unknown", `${p}.${k} is not a field of ${type}.`, { path: `${p}.${k}`, action: i, hint: didYouMean(k, Object.keys(spec.fields)) ?? `${type} takes: ${Object.keys(spec.fields).join(", ")}.` });
      else checkField(v, f, `${p}.${k}`, i);
    }
    for (const [k, f] of Object.entries(spec.fields))
      if (f.required && a[k] === undefined) err("field.missing", `${p} (${type}) needs "${k}".`, { path: `${p}.${k}`, action: i, hint: f.doc });
    if (spec.oneOf) {
      const met = spec.oneOf.filter((group) => group.every((k) => a[k] !== undefined));
      const touched = spec.oneOf.filter((group) => group.some((k) => a[k] !== undefined));
      if (met.length !== 1 || touched.length !== 1)
        err("field.one_of", `${p} (${type}) takes either ${spec.oneOf.map((g) => g.join(" + ")).join(" or ")}, not both or neither.`, { path: p, action: i });
    }
    if (spec.anyOf && !spec.anyOf.some((k) => a[k] !== undefined))
      err("field.any_of", `${p} (${type}) needs at least one of ${spec.anyOf.join(", ")}.`, { path: p, action: i });
  });
  // Paths from files need a size; scale and a box contradict each other.
  actions.forEach((a: Record<string, unknown>, i) => {
    if (a.type !== "path") return;
    const p = `actions[${i}]`;
    if (a.scale !== undefined && (a.w !== undefined || a.h !== undefined))
      err("path.scale_and_fit", `${p} has scale and w/h.`, { path: p, action: i, hint: "Use w and/or h to fit it into a box, or scale alone." });
    if (a.file !== undefined && a.w === undefined && a.h === undefined)
      err("path.needs_size", `${p} draws "${a.file}" but has no w or h.`, { path: p, action: i, hint: "Give w (and/or h) in board px, e.g. w: 1200; (x, y) is then the centre." });
  });
  if (failed()) return finish();

  // Read path files into path data, thinned to a third of a board px.
  const normalized = (actions as Action[]).map((a, i) => {
    if (a.type !== "path" || a.file === undefined) return a;
    const p = `actions[${i}].file`;
    if (!opts.loader) {
      warn("narration.no_loader", `${p} "${a.file}" was not read here.`, { path: p, action: i, hint: "Check the scene with `whiteboard check` so the file is read." });
      return a;
    }
    const r = readShapeFile(a.file, opts.loader);
    if (r.missing) {
      err("path.file_missing", `${p}: "${a.file}" does not exist.`, { path: p, action: i, hint: "Paths are relative to the scene file." });
      return a;
    }
    if (r.problem) {
      err("path.invalid", `${p}: "${a.file}" cannot be drawn: ${r.problem}.`, { path: p, action: i });
      return a;
    }
    if (r.skipped?.length) warn("path.skipped", `${p}: ${r.skipped.map((t) => `<${t}>`).join(", ")} in "${a.file}" cannot be drawn and were left out.`, { path: p, action: i });
    const b = boundsOf(r.polys!);
    const scale = Math.min(a.w !== undefined ? a.w / Math.max(b.w, 1e-9) : Infinity, a.h !== undefined ? a.h / Math.max(b.h, 1e-9) : Infinity);
    const { file: _file, ...rest } = a;
    return { ...rest, d: toD(r.polys!, 0.3 / scale) };
  });
  if (failed()) return finish();

  // Names and references, in order
  const scene: Scene = {
    ...(input as unknown as Scene),
    ...(narration ? { narration } : {}),
    ...(input.shapes !== undefined ? { shapes } : {}),
    actions: normalized,
  };
  const style = { ...DEFAULT_STYLE, ...scene.style };
  const video = { ...DEFAULT_VIDEO, ...scene.video };
  const defined = new Map<string, number>();
  const later = new Map<string, number>();
  scene.actions.forEach((a, i) => {
    const id = (a as { id?: string }).id;
    if (id && !later.has(id)) later.set(id, i);
  });
  let drawnSoFar = 0;
  scene.actions.forEach((a, i) => {
    const p = `actions[${i}]`;
    const ref = (value: unknown, field: string) => {
      if (typeof value !== "string") return;
      if (defined.has(value)) return;
      const ahead = later.get(value);
      if (ahead !== undefined && ahead >= i)
        err("ref.forward", `${p}.${field} refers to "${value}", which is only drawn later at actions[${ahead}].`, { path: `${p}.${field}`, action: i, hint: "Reorder so the target is drawn first." });
      else
        err("ref.unknown", `${p}.${field} refers to "${value}", but nothing with that id is drawn before it.`, {
          path: `${p}.${field}`,
          action: i,
          hint: didYouMean(value, defined.keys()) ?? (defined.size ? `Known ids: ${[...defined.keys()].join(", ")}.` : "Give the drawing an id first."),
        });
    };
    switch (a.type) {
      case "arrow":
        ref(a.from, "from");
        ref(a.to, "to");
        if (JSON.stringify(a.from) === JSON.stringify(a.to)) err("arrow.same_ends", `${p} starts and ends at the same place.`, { path: p, action: i });
        break;
      case "underline":
      case "circle":
      case "point":
      case "annotate":
        ref(a.target, "target");
        break;
      case "check":
        if ("target" in a) ref(a.target, "target");
        break;
      case "camera":
        if (Array.isArray(a.focus)) a.focus.forEach((f, k) => ref(f, `focus[${k}]`));
        if (a.focus === "all" && drawnSoFar === 0) err("camera.nothing_drawn", `${p} asks for "all" before anything is drawn.`, { path: p, action: i });
        break;
    }
    if (DRAWING.has(a.type)) drawnSoFar++;
    const id = (a as { id?: string }).id;
    if (id) {
      if (defined.has(id)) err("id.duplicate", `${p}.id "${id}" is already used by actions[${defined.get(id)}].`, { path: `${p}.id`, action: i });
      else defined.set(id, i);
    }
  });

  // Text the font can actually write
  scene.actions.forEach((a, i) => {
    if (a.type !== "write" && a.type !== "annotate") return;
    const p = `actions[${i}].text`;
    const fontName = a.font ?? style.font;
    const font = FONTS[fontName];
    if (!font) return;
    const missing = [...new Set([...a.text].filter((ch) => ch !== "\n" && !canWrite(fontName, ch)))];
    if (ARABIC_MARKS.test(a.text)) warn("text.marks_dropped", `${p}: Arabic vowel marks (harakat) are left out of the handwriting.`, { path: p, action: i, hint: "Fine for most text; remove them to silence this." });
    if (missing.length) {
      const swaps = missing.map((ch) => (GLYPH_SWAPS[ch] ? `"${ch}" → "${GLYPH_SWAPS[ch]}"` : `"${ch}" (U+${ch.codePointAt(0)!.toString(16).toUpperCase()}) → remove`));
      err("text.glyph_missing", `${p}: font ${fontName} cannot write ${missing.map((c) => `"${c}"`).join(", ")}.`, { path: p, action: i, hint: swaps.join("; ") });
    }
    const [maxLines, maxChars] = a.type === "write" ? [8, 40] : [3, 24];
    const lines = a.text.split("\n");
    if (lines.length > maxLines) err("text.too_many_lines", `${p} has ${lines.length} lines; at most ${maxLines}.`, { path: p, action: i, hint: "Split it into several actions." });
    const longest = Math.max(...lines.map((l) => l.length));
    if (longest > maxChars) warn("text.long_line", `${p} has a ${longest}-character line; ${a.type} text reads best under ${maxChars}.`, { path: p, action: i, hint: "Break it with \\n or shorten it." });
  });

  // Paths: something left to draw, and not too much.
  const pieces = new Map<number, number>();
  scene.actions.forEach((a, i) => {
    if (a.type !== "path" || a.d === undefined && a.shape === undefined) return;
    const p = `actions[${i}]`;
    let placed;
    try {
      placed = placePath(a, scene);
    } catch (e) {
      return err("path.invalid", `${p} cannot be drawn: ${(e as Error).message}.`, { path: p, action: i });
    }
    if (!placed.pieces)
      return err("path.empty", `${p} has nothing left to draw: its biggest piece is ${placed.biggest.toFixed(0)} board px.`, {
        path: p,
        action: i,
        hint: a.minSize !== undefined ? `Lower minSize below ${Math.floor(placed.biggest)}, or make the drawing bigger.` : "Make the drawing bigger (w, h or scale).",
      });
    if (placed.pieces > MAX_PIECES)
      err("path.too_many", `${p} would draw ${placed.pieces} pieces; at most ${MAX_PIECES}.`, { path: p, action: i, hint: "Keep the biggest with largest (e.g. 30), or drop small ones with minSize (e.g. 20)." });
    pieces.set(i, placed.pieces);
  });

  // Narration: say lines against the real cues
  const sayers = scene.actions.map((a, i) => (a.say ? i : -1)).filter((i) => i >= 0);
  for (const i of sayers) {
    const s = scene.actions[i].say!;
    if (s.length > 220) warn("narration.long_line", `actions[${i}].say is ${s.length} characters.`, { path: `actions[${i}].say`, action: i, hint: "Split it across the actions it talks about, so drawing and voice stay together." });
  }
  const n = scene.narration;
  if (n?.clips !== undefined) {
    if (!sayers.length) warn("narration.clip_extra", "narration.clips is set but no action has a say line.", { path: "narration.clips" });
    else if (!opts.loader)
      warn("narration.no_loader", `narration.clips "${n.clips}" was not read here.`, { path: "narration.clips", hint: "Check the scene with `whiteboard check` so the clips are measured." });
    else {
      const names = opts.loader.listDir(n.clips);
      if (names === undefined)
        err("narration.clip_missing", `narration.clips: the folder "${n.clips}" does not exist.`, { path: "narration.clips", hint: "Paths are relative to the scene file." });
      else {
        const { byLine, duplicates } = numberClips(names);
        for (const [k, a, b] of duplicates)
          err("narration.clip_missing", `narration.clips has two clips for line ${k}: ${a} and ${b}.`, { path: "narration.clips", hint: "Keep one clip per line number." });
        const missing = sayers.map((_, k) => k + 1).filter((k) => !byLine.has(k));
        if (missing.length)
          err("narration.clip_missing", `narration.clips has no clip for say line${missing.length > 1 ? "s" : ""} ${missing.join(", ")} (of ${sayers.length}).`, {
            path: "narration.clips",
            hint: `Name the clips by line number: 1.wav ... ${sayers.length}.wav. Line ${missing[0]} is actions[${sayers[missing[0] - 1]}]: "${clip(scene.actions[sayers[missing[0] - 1]].say!)}".`,
          });
        const extra = [...byLine.keys()].filter((k) => k > sayers.length).sort((a, b) => a - b);
        if (extra.length)
          warn("narration.clip_extra", `narration.clips has clips for lines ${extra.join(", ")}, but there are only ${sayers.length} say lines.`, { path: "narration.clips" });
        if (!missing.length && !duplicates.length) {
          const durations: number[] = [];
          for (let k = 1; k <= sayers.length; k++) {
            const name = byLine.get(k)!;
            const secs = opts.loader.audioSeconds(clipPath(n.clips, name));
            if (secs === undefined || Number.isNaN(secs)) err("narration.file_type", `narration.clips: ${name} is not audio whiteboard can read.`, { path: "narration.clips", hint: "Convert it to 16-bit PCM WAV, e.g. ffmpeg -i in.m4a -c:a pcm_s16le out.wav." });
            else durations.push(+secs.toFixed(3));
          }
          if (durations.length === sayers.length) n.lineDurations = durations;
        }
      }
    }
  }
  if (n?.lineDurations && n.lineDurations.length !== sayers.length)
    err("narration.durations", `narration.lineDurations has ${n.lineDurations.length} entries for ${sayers.length} say lines.`, { path: "narration.lineDurations" });
  const fileCues = scene.narration?.cues ?? [];
  if (sayers.length && fileCues.length) {
    const al = alignSays(
      sayers.map((i) => scene.actions[i].say!),
      fileCues,
    );
    if (!al.ok)
      err("narration.mismatch", `The say lines cannot be matched to the subtitles: ${al.message}.`, {
        path: "narration",
        hint: "Regenerate the voice-over from `whiteboard narration` so it has one cue (or more) per say line, or remove say lines the voice does not speak.",
      });
    else
      al.groups.forEach((g, k) => {
        if (al.scores[k] >= 0.5) return;
        const i = sayers[k];
        warn("narration.text_differs", `actions[${i}].say does not match the cue${g.length > 1 ? "s" : ""} it was given (${g.map((n) => n + 1).join(", ")}).`, {
          path: `actions[${i}].say`,
          action: i,
          hint: `say: "${clip(scene.actions[i].say!)}" / voice: "${clip(g.map((n) => fileCues[n].text).join(" "))}". Keep the say text and the voice-over in step.`,
        });
      });
  }
  if (scene.narration?.audio && !fileCues.length)
    warn("narration.unsynced", "narration.audio has no subtitles, so drawing follows estimated timings, not the voice.", {
      path: "narration.audio",
      hint: "Add the voice-over's SRT as narration.subtitles (most text-to-speech tools write one).",
    });
  if (scene.narration?.captions && !sayers.length && !fileCues.length)
    warn("narration.no_lines", "narration.captions is on but there is nothing to show.", { path: "narration.captions", hint: "Add say lines to actions, or narration.subtitles." });
  if (failed()) return finish();

  // Compile, then look at what would actually be on the board
  let tl: Timeline;
  try {
    tl = compile(scene);
  } catch (e) {
    err("compile.failed", `The scene could not be laid out: ${(e as Error).message}`);
    return finish();
  }
  layoutChecks(tl.elements, scene, err, warn);

  // Readability: cap height on screen when written, and in the closing shot
  const finalZoom = tl.cams.length ? tl.cams[tl.cams.length - 1].to.zoom : tl.cam0.zoom;
  for (const e of tl.elements) {
    if (e.kind !== "text" || !e.size) continue;
    const px = e.size * e.zoom;
    const name = describe(e);
    if (px < 0.02 * video.height)
      err("text.too_small", `${name} is ${px.toFixed(0)} px tall on screen when written; at least ${(0.02 * video.height).toFixed(0)} px.`, {
        path: `actions[${e.index}].size`,
        action: e.index,
        hint: `Raise size to ${Math.ceil((0.02 * video.height) / e.zoom)} or more.`,
      });
    else if (e.size * finalZoom < 0.012 * video.height)
      warn("text.small_in_final_shot", `${name} is only ${(e.size * finalZoom).toFixed(0)} px tall in the last shot.`, {
        action: e.index,
        hint: "Fine if the last shot is an overview; otherwise make the text larger or the board more compact.",
      });
  }

  const theme = THEMES[tl.style.theme];
  scene.actions.forEach((act, i) => {
    const c = (act as { color?: string }).color;
    if (typeof c !== "string") return;
    const ink = inkOf(theme, c);
    if (/^#[0-9a-fA-F]{6}$/.test(ink) && contrast(ink, theme.board) < 2)
      warn("color.low_contrast", `actions[${i}].color ${c} barely shows on a ${tl.style.theme}.`, {
        path: `actions[${i}].color`,
        action: i,
        hint: theme.chalk ? "Use a named colour: they map to chalk that shows on slate." : "Use black, blue, red or green, or a darker #rrggbb.",
      });
  });

  const held = new Set(tl.elements.filter((e) => e.offscreen).map((e) => e.index));
  for (const i of held)
    warn("camera.held_offscreen", `actions[${i}] (${scene.actions[i].type}) is drawn outside the held shot.`, {
      action: i,
      hint: 'Widen the held camera shot, or give this drawing "camera": "auto" so the camera goes to it.',
    });

  // Timing
  if (tl.fixedEnd !== undefined) {
    if (tl.fixedEnd < tl.contentEnd)
      err("timing.over_end", `video.end is ${formatTime(tl.fixedEnd)} but the drawing runs until ${formatTime(tl.contentEnd)}.`, {
        path: "video.end",
        hint: `Set video.end to ${Math.ceil(tl.contentEnd + 1)} or more, remove it, or raise style.handSpeed.`,
      });
    if (tl.fixedEnd < tl.narrationEnd)
      err("timing.over_end", `video.end is ${formatTime(tl.fixedEnd)} but the narration runs until ${formatTime(tl.narrationEnd)}.`, {
        path: "video.end",
        hint: `Set video.end to ${Math.ceil(tl.narrationEnd + 0.5)} or more, or remove it.`,
      });
  }
  if (tl.duration > MAX_DURATION) err("timing.too_long", `The video runs ${formatTime(tl.duration)}; at most ${formatTime(MAX_DURATION)}.`, { hint: "Split it into several scenes." });
  else if (tl.duration > LONG_DURATION) warn("timing.long", `The video runs ${formatTime(tl.duration)}.`);
  const mapped = sayers.length > 0 && fileCues.length > 0;
  // Drift cascades: once one line is late, every later line is too. Report the first few.
  let drifts = 0;
  let worst = 0;
  for (const b of tl.beats) {
    const a = scene.actions[b.index];
    if (b.asked === undefined) continue;
    const late = b.t0 - b.asked;
    if (mapped && a.say) {
      const where = { path: `actions[${b.index}].say`, action: b.index };
      const hint = "Earlier drawing takes longer than the voice allows: set dur or raise speed on earlier actions (or style.handSpeed), draw less before this line, or slow the voice-over.";
      if (late > 2 && ++drifts > 3) worst = Math.max(worst, late);
      else if (late > 2) err("narration.drift", `The voice reaches actions[${b.index}]'s line at ${formatTime(b.asked)}, but the drawing can only start at ${formatTime(b.t0)} (${late.toFixed(1)} s behind).`, { ...where, hint });
      else if (late > 0.5) warn("narration.behind", `actions[${b.index}] starts ${late.toFixed(1)} s after the voice reaches its line (${formatTime(b.asked)}).`, { ...where, hint });
    } else if (a.at !== undefined && late > 0.3)
      warn("timing.late", `actions[${b.index}] asks to start at ${formatTime(b.asked)} but cannot start before ${formatTime(b.t0)}.`, {
        path: `actions[${b.index}].at`,
        action: b.index,
        hint: "Earlier actions take longer than the narration allows: set dur or raise speed on them, or move this cue later.",
      });
  }

  for (const b of tl.beats)
    if (b.type === "path" && b.t1 - b.t0 > 25)
      warn("path.slow", `actions[${b.index}] takes ${(b.t1 - b.t0).toFixed(0)} s to draw (${pieces.get(b.index)} pieces).`, {
        path: `actions[${b.index}]`,
        action: b.index,
        hint: "Set dur to the seconds it may take, raise speed, or keep fewer pieces (largest, minSize).",
      });
  if (drifts > 3)
    err("narration.drift", `${drifts - 3} more say lines start over 2 s after the voice, up to ${worst.toFixed(1)} s.`, { path: "narration", hint: "Fix the first late line; the rest usually follow." });

  return finish(scene, tl);
}

function describe(e: Element): string {
  const what = e.text ? `${e.type} "${e.text.split("\n")[0].slice(0, 24)}"` : e.kind === "mark" && e.type === "annotate" ? "annotate arrow" : e.type;
  return `actions[${e.index}]${e.id ? ` #${e.id}` : ""} (${what})`;
}

const gapOf = (e: Element) => textGap(e.size ?? 40);

type Report2 = (code: string, message: string, extra?: Partial<Issue>) => void;

function layoutChecks(els: Element[], scene: Scene, err: Report2, warn: Report2) {
  for (const e of els) {
    const b = e.box;
    if (Math.abs(b.x) > 8000 || Math.abs(b.y) > 8000 || Math.abs(b.x + b.w) > 8000 || Math.abs(b.y + b.h) > 8000)
      err("layout.off_board", `${describe(e)} reaches past the board edge (±8000).`, { action: e.index });
  }

  for (let j = 0; j < els.length; j++)
    for (let i = 0; i < j; i++) {
      const a = els[i];
      const b = els[j];
      if (a.index === b.index || a.backdrop || b.backdrop) continue;
      if (a.related.includes(b.index) || b.related.includes(a.index)) continue;
      const texts = [a, b].filter((e) => e.kind === "text");
      const gap = texts.length ? Math.min(...texts.map(gapOf)) : 4;
      const hit = strokesTouch(b, a, (a.width + b.width) / 2 + gap);
      if (!hit) continue;
      const where = `near (${hit[0].toFixed(0)}, ${hit[1].toFixed(0)})`;

      if (texts.length === 2) {
        const ga = grow(a.box, gapOf(a));
        const gb = grow(b.box, gapOf(b));
        err("layout.overlap", `${describe(b)} runs into ${describe(a)} ${where}.`, { action: b.index, hint: nudge(b, ga, gb, scene) });
      } else if (texts.length === 1) {
        const text = texts[0];
        const other = text === a ? b : a;
        const enclosing = (other.type === "rect" || other.type === "ellipse") && containsPt(other.box, center(text.box));
        if (enclosing)
          err("layout.too_tight", `${describe(text)} touches the outline of ${describe(other)} ${where}.`, {
            action: text.index,
            hint: roomHint(text, other, scene),
          });
        else
          err("layout.overlap", `${describe(other)} runs into ${describe(text)} ${where}.`, {
            action: b.index,
            hint: scene.actions[b.index].type === "annotate" ? annotateHint() : "Move one of them apart. A mark meant for this text should target its id instead.",
          });
      } else if (a.type === "arrow" && b.type === "arrow") {
        warn("layout.crossing", `${describe(b)} crosses ${describe(a)} ${where}.`, { action: b.index, hint: "Crossing arrows are hard to follow: bend one with curve or move a box." });
      } else {
        err("layout.overlap", `${describe(b)} runs into ${describe(a)} ${where}.`, {
          action: b.index,
          hint: scene.actions[b.index].type === "annotate" ? annotateHint() : "Move one of them so their strokes stay apart.",
        });
      }
    }
}

/** How big the box or ellipse around a text must be, in its own fields. */
function roomHint(text: Element, shape: Element, scene: Scene): string {
  const m = gapOf(text) + (text.width + shape.width) / 2 + 10;
  const tb = text.box;
  const a = scene.actions[shape.index] as { type: string; w?: number; h?: number; rx?: number; ry?: number };
  const keep = `Keep about ${Math.ceil(m)} px between letters and outline`;
  if (a.type === "rect" && a.w !== undefined && a.h !== undefined) {
    const w = Math.ceil(tb.w + 2 * m + 16);
    const h = Math.ceil(tb.h + 2 * m + 16);
    const grow = [w > a.w ? `w ${a.w} → ${w}` : "", h > a.h ? `h ${a.h} → ${h}` : ""].filter(Boolean).join(", ");
    return `${keep}: ${grow ? `enlarge the rect (${grow}), ` : "centre the text in the rect, "}or shrink the text.`;
  }
  if (a.type === "ellipse" && a.rx !== undefined && a.ry !== undefined) {
    const rx = Math.ceil((tb.w / 2 + m) * Math.SQRT2);
    const ry = Math.ceil((tb.h / 2 + m) * Math.SQRT2);
    const grow = [rx > a.rx ? `rx ${a.rx} → ${rx}` : "", ry > a.ry ? `ry ${a.ry} → ${ry}` : ""].filter(Boolean).join(", ");
    return `${keep}: ${grow ? `enlarge the ellipse (${grow}), ` : "centre the text in the ellipse, "}or shrink the text.`;
  }
  return `${keep}: enlarge the ${shape.type} or shrink the text.`;
}

const annotateHint = () => "No side of the target had room for the label: set side to where the board is empty, change distance, or move the drawings around it.";

/** The smallest move of b (up/down/left/right) that clears a, as a hint with numbers. */
function nudge(b: Element, ga: Rect, gb: Rect, scene: Scene): string {
  const act = scene.actions[b.index] as { type: string; x?: number; y?: number };
  if (act.x === undefined || act.y === undefined) return act.type === "annotate" ? annotateHint() : "Move one of them apart.";
  const down = ga.y + ga.h - gb.y;
  const up = gb.y + gb.h - ga.y;
  const right = ga.x + ga.w - gb.x;
  const left = gb.x + gb.w - ga.x;
  const options: [number, string][] = [
    [down, `move it down: y ${act.y} → ${Math.ceil(act.y + down + 2)}`],
    [up, `move it up: y ${act.y} → ${Math.floor(act.y - up - 2)}`],
    [right, `move it right: x ${act.x} → ${Math.ceil(act.x + right + 2)}`],
    [left, `move it left: x ${act.x} → ${Math.floor(act.x - left - 2)}`],
  ];
  options.sort((p, q) => p[0] - q[0]);
  return `Smallest fix: ${options[0][1]} (or ${options[1][1]}), or reduce a size.`;
}
