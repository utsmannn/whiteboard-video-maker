// Compiles a scene into a timeline: strokes with start and end times, the marker's path,
// camera moves, pointer gestures and narration cues, timed by stroke length and narration.
import { strokesTouch, textGap, type Inked } from "./collide";
import { DEFAULT_FONT, layoutText } from "./font";
import { Pt, Rect, boundsOf, center, clamp, cumulative, dist, edgePoint, grow, lerpPt, union } from "./geometry";
import { alignSays } from "./narration";
import { hash } from "./random";
import { ColorName, THEMES, ThemeName, inkOf } from "./theme";
import * as shape from "./shapes";
import { Cue, seconds } from "./time";
import { Placed, Placement, flattenPath, place } from "./vector";

type Ink = ColorName | (string & {});
type Target = string | Pt;
/** Seconds, or a string like "2m", "1:30", "cue:3". */
export type Time = number | string;

/** Fields every action may carry. */
type Base = {
  /** Start no earlier than this (to sync with narration). */
  at?: Time;
  /** A narration line spoken as this action starts. */
  say?: string;
};

type Common = Base & {
  /** Name this drawing so later actions can point at it, circle it or connect to it. */
  id?: string;
  color?: Ink;
  /** Marker width in world px. */
  width?: number;
  /** Seconds to wait after this action. Default 0.35. */
  gap?: number;
  /** Speed multiplier for the hand. */
  speed?: number;
  /** Seconds the strokes take; overrides speed. */
  dur?: number;
  /** auto: move to it if off-screen or shown small; hold: keep the shot; follow: pan with the pen. */
  camera?: CameraMode;
};

export type CameraMode = "auto" | "hold" | "follow";

export type Side = "auto" | "top" | "bottom" | "left" | "right" | "top-left" | "top-right" | "bottom-left" | "bottom-right";

export type Action =
  | (Common & { type: "write"; text: string; x: number; y: number; size: number; align?: "left" | "center" | "right"; font?: string })
  | (Common & { type: "rect"; x: number; y: number; w: number; h: number })
  | (Common & { type: "ellipse"; x: number; y: number; rx: number; ry: number })
  | (Common & { type: "line"; from: Pt; to: Pt })
  | (Common & { type: "path"; d?: string; file?: string; shape?: string } & Placement)
  | (Common & { type: "arrow"; from: Target; to: Target; curve?: number })
  | (Common & { type: "underline"; target: string; twice?: boolean })
  | (Common & { type: "circle"; target: string; pad?: number })
  | (Common & { type: "check"; size: number } & ({ x: number; y: number } | { target: string }))
  | (Common & { type: "annotate"; target: Target; text: string; side?: Side; distance?: number; size?: number; font?: string })
  | (Base & { type: "pen"; color?: Ink; width?: number })
  | (Base & { type: "point"; target: Target; dur?: number; gap?: number })
  | (Base & { type: "camera"; focus: string[] | "all" | Rect; zoom?: number; dur?: number; pad?: number; gap?: number; hold?: boolean })
  | (Base & { type: "stop"; dur: Time; freeze?: boolean });

export type Cam = { x: number; y: number; zoom: number };

export type Stroke = {
  pts: Pt[];
  cum: number[];
  len: number;
  t0: number;
  t1: number;
  color: string;
  width: number;
  text: boolean;
};

/** null = the marker is out of frame, resting in the hand below the board. */
export type PenSeg =
  | { t0: number; t1: number; kind: "draw"; stroke: number }
  | { t0: number; t1: number; kind: "move"; from: Pt | null; to: Pt | null };

/** linear: one leg of a pan that follows the pen, so legs join without easing in and out. */
export type CamMove = { t0: number; t1: number; from: Cam; to: Cam; ease?: "linear" };
export type PointerGesture = { t0: number; t1: number; target: Pt };
export type Span = { t0: number; t1: number };
/** Text scribbles; a line is one steady drag per stroke. */
export type Sound = Span & { kind: "write" | "line" };

/** What one drawing action left on the board, for the gate's layout checks. */
export type Element = Inked & {
  index: number;
  type: Action["type"];
  id?: string;
  kind: "text" | "shape" | "mark";
  /** For text: cap height to baseline. */
  markBox?: Rect;
  size?: number;
  text?: string;
  /** Elements this one is attached to (arrow ends, marks' targets). */
  related: number[];
  /** Camera zoom while it is drawn. */
  zoom: number;
  /** A base layer (path with backdrop): others may cross it. */
  backdrop?: boolean;
  /** Drawn under a held camera, partly or wholly outside the frame. */
  offscreen?: boolean;
};

/** When each action starts and ends. `asked` is the time it was told to start, if any. */
export type Beat = { index: number; type: Action["type"]; id?: string; t0: number; t1: number; asked?: number };

/** A narration line on the timeline. `action` is the action that says it, if any. */
export type TimedCue = Cue & { action?: number; estimated: boolean };

export type Style = {
  theme?: ThemeName;
  font?: string;
  messiness?: number;
  wear?: number;
  workZoom?: number;
  handSpeed?: number;
};

export type Video = { width?: number; height?: number; fps?: number; end?: Time };

export type Narration = {
  /** Show the narration as subtitles. Default false. */
  captions?: boolean;
  /** SRT/VTT next to the scene with real timings (usually from text-to-speech). The CLI reads it into `cues`. */
  subtitles?: string;
  cues?: Cue[];
  /** Folder of voice clips, one per say line (1.wav, 2.wav...). The CLI measures them into lineDurations. */
  clips?: string;
  /** Seconds each say line takes, in order. */
  lineDurations?: number[];
  /** Voice-over audio next to the scene, mixed in by the CLI after rendering. */
  audio?: string;
  /** Length of the audio in seconds (the CLI fills it in). */
  duration?: number;
  /** Seconds into the video where the subtitles/audio start. */
  offset?: number;
  /** Speaking rate used to estimate how long `say` lines take, in words per minute. */
  wpm?: number;
};

/** A reusable shape: SVG path data, or a file the CLI reads into path data. */
export type ShapeDef = string | { d?: string; file?: string };

export type Scene = {
  title?: string;
  notes?: string;
  video?: Video;
  style?: Style;
  narration?: Narration;
  shapes?: Record<string, ShapeDef>;
  actions: Action[];
};

export const DEFAULT_STYLE: Required<Style> = {
  theme: "whiteboard",
  font: DEFAULT_FONT,
  messiness: 0.8,
  wear: 0.6,
  workZoom: 1.35,
  handSpeed: 1,
};
export const DEFAULT_VIDEO = { width: 1920, height: 1080, fps: 30 };
export const DEFAULT_WPM = 150;

export type Timeline = {
  strokes: Stroke[];
  pen: PenSeg[];
  cams: CamMove[];
  cam0: Cam;
  pointers: PointerGesture[];
  sounds: Sound[];
  /** Spans where the camera holds dead still (stop with freeze). */
  freezes: Span[];
  /** Narration lines, in video time. */
  cues: TimedCue[];
  captions: boolean;
  duration: number;
  /** When the last drawing, move or gesture ends. */
  contentEnd: number;
  narrationEnd: number;
  /** video.end in seconds, when the scene fixes it. */
  fixedEnd?: number;
  width: number;
  height: number;
  fps: number;
  style: Required<Style>;
  elements: Element[];
  beats: Beat[];
};

export type CompileOptions = {
  /** Seconds of stillness after the last action. */
  tail?: number;
};

const SIDES: Record<Exclude<Side, "auto">, Pt> = {
  top: [0, -1],
  bottom: [0, 1],
  left: [-1, 0],
  right: [1, 0],
  "top-left": [-0.8, -0.6],
  "top-right": [0.8, -0.6],
  "bottom-left": [-0.8, 0.6],
  "bottom-right": [0.8, 0.6],
};
const AUTO_ORDER: Exclude<Side, "auto">[] = ["top-right", "right", "top-left", "left", "bottom-right", "bottom-left", "top", "bottom"];

/** How long a line takes to say at `wpm`, with a breath at each sentence end. */
export function speechSeconds(text: string, wpm = DEFAULT_WPM): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const stops = (text.match(/[.!?;:](\s|$)/g) ?? []).length;
  return Math.max(1, (words / wpm) * 60 + stops * 0.25);
}

const flatCache = new Map<string, Pt[][]>();

/** The path data a path action draws: its own d, or the d of the shape it names. */
export function pathData(a: { d?: string; file?: string; shape?: string }, scene: Pick<Scene, "shapes">): string {
  if (a.d !== undefined) return a.d;
  if (a.shape !== undefined) {
    const def = scene.shapes?.[a.shape];
    if (def === undefined) throw new Error(`no shape named "${a.shape}"`);
    const d = typeof def === "string" ? def : def.d;
    if (d === undefined) throw new Error(`shape "${a.shape}" has not been read from its file yet`);
    return d;
  }
  throw new Error(a.file !== undefined ? `path file "${a.file}" has not been read yet (run it through the CLI)` : "path needs d, file or shape");
}

/** A path action's strokes on the board, before the hand-drawn wobble. */
export function placePath(a: Extract<Action, { type: "path" }>, scene: Pick<Scene, "shapes">): Placed {
  const d = pathData(a, scene);
  let raw = flatCache.get(d);
  if (!raw) {
    raw = flattenPath(d);
    if (flatCache.size > 50) flatCache.clear();
    flatCache.set(d, raw);
  }
  return place(raw, a);
}

type Part = { polys: Pt[][]; text: boolean; width: number; speed: number; letter?: number };

export function compile(scene: Scene, opt: CompileOptions = {}): Timeline {
  const style = { ...DEFAULT_STYLE, ...scene.style };
  const video = { ...DEFAULT_VIDEO, ...scene.video };
  const script = scene.actions;
  const W = video.width;
  const H = video.height;
  const workZoom = style.workZoom;
  const narr = scene.narration ?? {};
  const offset = narr.offset ?? 0;
  const wpm = narr.wpm ?? DEFAULT_WPM;
  // Real cues (from a subtitle file) win over estimates; `say` lines map onto them in order.
  const fileCues: Cue[] = (narr.cues ?? []).map((c) => ({ ...c, start: c.start + offset, end: c.end + offset }));
  const sayers = script.map((a, i) => (a.say ? i : -1)).filter((i) => i >= 0);
  const mapped = sayers.length > 0 && fileCues.length > 0;
  let groups: number[][] = [];
  if (mapped) {
    const al = alignSays(sayers.map((i) => script[i].say!), fileCues);
    if (!al.ok) throw new Error(al.message);
    groups = al.groups;
  }
  const cues: TimedCue[] = sayers.length === 0 ? fileCues.map((c) => ({ ...c, estimated: false })) : [];

  const strokes: Stroke[] = [];
  const pen: PenSeg[] = [];
  const cams: CamMove[] = [];
  const pointers: PointerGesture[] = [];
  const sounds: Sound[] = [];
  const freezes: Span[] = [];
  const named: Record<string, Rect> = {};
  const namedIndex: Record<string, number> = {};
  const drawn: Rect[] = [];
  const elements: Element[] = [];
  const beats: Beat[] = [];
  const refIndex = (t: Target | undefined) => (typeof t === "string" && t in namedIndex ? [namedIndex[t]] : []);

  const resolve = (t: Target): Pt => {
    if (typeof t !== "string") return t;
    const r = named[t];
    if (!r) throw new Error(`nothing named "${t}" has been drawn yet`);
    return center(r);
  };
  const rectOf = (id: string) => {
    const r = named[id];
    if (!r) throw new Error(`nothing named "${id}" has been drawn yet`);
    return r;
  };
  const targetRect = (t: Target): Rect => (typeof t === "string" ? rectOf(t) : { x: t[0] - 6, y: t[1] - 6, w: 12, h: 12 });

  // With captions on, the bottom of the frame belongs to the subtitles: frame the work above them.
  const band = narr.captions ? 0.16 : 0;
  const fit = (r: Rect, pad = 0.14, maxZoom = workZoom, force?: number): Cam => {
    const z = Math.min((W * (1 - 2 * pad)) / Math.max(r.w, 1), (H * (1 - band) * (1 - 2 * pad)) / Math.max(r.h, 1));
    const zoom = force ?? clamp(z, 0.3, maxZoom);
    const [x, y] = center(r);
    return { x, y: y + (H * band) / 2 / zoom, zoom };
  };
  const view = (c: Cam, inset: number): Rect => {
    const w = W / c.zoom;
    const h = H / c.zoom;
    const above = h * (1 - band);
    return { x: c.x - w / 2 + w * inset, y: c.y - h / 2 + above * inset, w: w * (1 - 2 * inset), h: above * (1 - 2 * inset) };
  };
  const aim = (p: Pt, zoom: number): Cam => ({ x: p[0], y: p[1] + (H * band) / 2 / zoom, zoom });
  const inside = (r: Rect, v: Rect) => r.x >= v.x && r.y >= v.y && r.x + r.w <= v.x + v.w && r.y + r.h <= v.y + v.h;
  const camDur = (a: Cam, b: Cam) => {
    const d = (Math.hypot(b.x - a.x, b.y - a.y) * Math.min(a.zoom, b.zoom)) / W + Math.abs(Math.log(b.zoom / a.zoom));
    return clamp(0.85 + d * 1.5, 0.9, 2.6);
  };

  // Start framed on the first thing that gets drawn; a leading camera action overrides it.
  let cam: Cam = { x: 0, y: 0, zoom: workZoom };
  let camSet = false;
  let camFree = 0;
  // A camera action with hold keeps its shot for the drawings after it.
  let held = false;
  let t = 0.5;
  let tip: Pt | null = null;
  const theme = THEMES[style.theme];
  let penColor: string = theme.ink.black;
  let penWidth: number | undefined;
  let spoken = 0;
  let speechFree = 0;

  const moveCam = (to: Cam, at: number, dur?: number) => {
    const d = dur ?? camDur(cam, to);
    const start = Math.max(at, camFree);
    cams.push({ t0: start, t1: start + d, from: cam, to });
    cam = to;
    camFree = start + d;
    return start + d;
  };
  const penTo = (to: Pt | null, at: number, dur?: number) => {
    const d = dur ?? (tip === null || to === null ? 0.5 : clamp(0.12 + dist(tip, to) / 2200, 0.12, 0.6));
    pen.push({ t0: at, t1: at + d, kind: "move", from: tip, to });
    tip = to;
    return at + d;
  };
  // Pans at the current zoom with the pen's average position over the last and next 0.6 s,
  // easing in from the shot it starts in and settling on where the line ends.
  const followPen = (drawn: Stroke[]) => {
    // Lines are drawn with a sine ease, so a point at share f of the length is reached at acos(1 - 2f) / pi.
    const when = (st: Stroke, f: number) => st.t0 + (st.text ? f : Math.acos(1 - 2 * f) / Math.PI) * (st.t1 - st.t0);
    const track: [number, Pt][] = drawn.flatMap((st) => st.pts.map((p, i): [number, Pt] => [when(st, st.len ? st.cum[i] / st.len : 0), p]));
    const near = (tc: number): Pt => {
      const w = track.filter(([tk]) => Math.abs(tk - tc) <= 0.6);
      const use = w.length ? w : [track.reduce((b, k) => (Math.abs(k[0] - tc) < Math.abs(b[0] - tc) ? k : b))];
      return [use.reduce((sum, k) => sum + k[1][0], 0) / use.length, use.reduce((sum, k) => sum + k[1][1], 0) / use.length];
    };
    const t0 = Math.max(track[0][0], camFree);
    const t1 = track[track.length - 1][0];
    if (t1 - t0 < 0.4) return;
    const start: Pt = [cam.x, cam.y - (H * band) / 2 / cam.zoom];
    const end = near(t1);
    const n = Math.ceil((t1 - t0) / 0.2);
    const smooth = (u: number) => 0.5 - Math.cos(Math.PI * clamp(u, 0, 1)) / 2;
    for (let j = 0; j < n; j++) {
      const k = t0 + ((j + 1) * (t1 - t0)) / n;
      const p = near(k);
      const inP = lerpPt(start, p, smooth((k - t0) / 0.8));
      const to = aim(lerpPt(inP, end, smooth((k - (t1 - 0.8)) / 0.8)), cam.zoom);
      cams.push({ t0: t0 + (j * (t1 - t0)) / n, t1: k, from: cam, to, ease: "linear" });
      cam = to;
    }
    camFree = t1;
  };
  const restPen = (at: number) => (tip === null ? at : penTo(null, at));
  const colorOf = (c: Ink | undefined) => (c === undefined ? undefined : inkOf(theme, c));

  for (let ai = 0; ai < script.length; ai++) {
    const a = script[ai];
    let asked: number | undefined;
    if (a.at !== undefined) asked = seconds(a.at, fileCues);

    // Narration: a mapped line starts at its real cue; an estimated one waits for the previous line.
    if (a.say) {
      if (mapped) {
        const run = groups[spoken];
        asked = Math.max(asked ?? 0, fileCues[run[0]].start);
        for (const n of run) cues.push({ ...fileCues[n], action: ai, estimated: false });
      } else {
        const start = Math.max(t, asked ?? 0, speechFree);
        asked = start;
        const real = narr.lineDurations?.[spoken];
        const end = start + (real ?? speechSeconds(a.say, wpm));
        cues.push({ start, end, text: a.say, action: ai, estimated: real === undefined });
        speechFree = end + (real === undefined ? 0.2 : 0.3);
      }
      spoken++;
    }
    if (asked !== undefined) t = Math.max(t, asked);

    const seed = hash(JSON.stringify({ ...a, say: undefined, at: undefined })) + ai;
    const beatStart = t;
    const beat = (t1: number, id?: string) => beats.push({ index: ai, type: a.type, id, t0: beatStart, t1, asked });

    if (a.type === "stop") {
      const d = seconds(a.dur);
      if (d >= 1.2) restPen(t);
      if (a.freeze) freezes.push({ t0: t, t1: t + d });
      t += d;
      beat(t);
      continue;
    }

    if (a.type === "pen") {
      const next = colorOf(a.color);
      // Picking up a different marker: the hand leaves the frame and comes back with it.
      if (next && next !== penColor && tip !== null) t = restPen(t) + 0.25;
      if (next) penColor = next;
      if (a.width !== undefined) penWidth = a.width;
      beat(t);
      continue;
    }

    if (a.type === "camera") {
      // A focus box is centred on (x, y), like rect.
      const box = (f: Rect): Rect => ({ x: f.x - f.w / 2, y: f.y - f.h / 2, w: f.w, h: f.h });
      const r = a.focus === "all" ? union(...drawn) : Array.isArray(a.focus) ? union(...a.focus.map(rectOf)) : box(a.focus);
      const target = fit(r, a.pad ?? 0.12, a.focus === "all" ? 2 : workZoom, a.zoom);
      held = a.hold ?? false;
      if (!camSet) {
        cam = target;
        camSet = true;
        beat(t);
        continue;
      }
      restPen(t);
      const end = moveCam(target, t, a.dur);
      beat(end);
      t = end + (a.gap ?? 0.2);
      continue;
    }

    if (a.type === "point") {
      const p = resolve(a.target);
      const tr = typeof a.target === "string" ? rectOf(a.target) : grow({ x: p[0], y: p[1], w: 0, h: 0 }, 60);
      if (!inside(tr, view(cam, 0.12))) t = moveCam(fit(union(tr, view(cam, 0.2)), 0.1, cam.zoom), t);
      restPen(t);
      const d = a.dur ?? 1.8;
      pointers.push({ t0: t, t1: t + d, target: p });
      beat(t + d);
      t += d + (a.gap ?? 0.2);
      continue;
    }

    // Drawing actions: each yields one or more parts, drawn in order.
    const color = colorOf(a.color) ?? penColor;
    const width = a.width ?? penWidth ?? 6;
    const parts: Part[] = [];
    const els: Omit<Element, "index" | "type" | "zoom">[] = [];
    let context: Rect[] = [];
    let mark: Rect | undefined;
    const textWidth = (size: number) => a.width ?? clamp(size * 0.085, 3.5, 11);
    const shapePart = (polys: Pt[][], speed: number) => parts.push({ polys, text: false, width, speed });

    switch (a.type) {
      case "write": {
        const lay = layoutText(a.text, { x: a.x, y: a.y, size: a.size, align: a.align ?? "center", font: a.font ?? style.font, messiness: style.messiness, seed });
        const w = textWidth(a.size);
        parts.push({ polys: lay.strokes, text: true, width: w, speed: a.size * 30, letter: a.size });
        mark = lay.box;
        els.push({ id: a.id, kind: "text", polys: lay.strokes, box: lay.bounds, markBox: lay.box, width: w, size: a.size, text: a.text, related: [] });
        break;
      }
      case "rect":
      case "ellipse":
      case "line":
      case "path": {
        const polys =
          a.type === "rect"
            ? shape.rect({ x: a.x - a.w / 2, y: a.y - a.h / 2, w: a.w, h: a.h }, seed)
            : a.type === "ellipse"
              ? shape.ellipse(a.x, a.y, a.rx, a.ry, seed)
              : a.type === "line"
                ? [shape.line(a.from, a.to, seed)]
                : placePath(a, scene).polys.map((p, i) => shape.wobble(p, seed + i, 0.8));
        shapePart(polys, a.type === "path" ? 1300 : 1500);
        els.push({ id: a.id, kind: "shape", polys, box: boundsOf(polys), width, related: [], backdrop: a.type === "path" && a.backdrop === true });
        break;
      }
      case "arrow": {
        const fromR = typeof a.from === "string" ? rectOf(a.from) : null;
        const toR = typeof a.to === "string" ? rectOf(a.to) : null;
        let p0 = resolve(a.from);
        let p1 = resolve(a.to);
        const curve = a.curve ?? 0;
        // Aim each end from the shaft's bend, not the far centre, so curved arrows leave boxes cleanly.
        const mid: Pt = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
        const L = dist(p0, p1);
        const bend: Pt = [mid[0] - ((p1[1] - p0[1]) / L) * curve * L, mid[1] + ((p1[0] - p0[0]) / L) * curve * L];
        // The ends stand 18 and 22 px off the boxes; close boxes share what room there is, or the
        // two offsets would cross and the arrow would point back.
        const e0 = fromR ? edgePoint(fromR, bend, 0) : p0;
        const e1 = toR ? edgePoint(toR, bend, 0) : p1;
        const ahead = (e1[0] - e0[0]) * (p1[0] - p0[0]) + (e1[1] - e0[1]) * (p1[1] - p0[1]) > 0;
        const room = ahead ? dist(e0, e1) : 0;
        if (room < 8) throw new Error(`actions[${ai}] (arrow): its ends touch or overlap, so there is no room for an arrow`);
        const k = clamp((room - 24) / 40, 0, 1);
        if (fromR) p0 = edgePoint(fromR, bend, 18 * k);
        if (toR) p1 = edgePoint(toR, bend, 22 * k);
        const polys = shape.arrow(p0, p1, seed, curve, Math.min(18 + width * 1.6, dist(p0, p1) * 0.45));
        shapePart(polys, 1700);
        context = [fromR, toR].filter((r): r is Rect => r !== null);
        els.push({ id: a.id, kind: "mark", polys, box: boundsOf(polys), width, related: [...refIndex(a.from), ...refIndex(a.to)] });
        break;
      }
      case "underline":
      case "circle": {
        const r = rectOf(a.target);
        const polys = a.type === "underline" ? shape.underline(r, seed, a.twice) : shape.circleAround(r, seed, a.pad);
        shapePart(polys, a.type === "underline" ? 2000 : 1900);
        context = [r];
        els.push({ id: a.id, kind: "mark", polys, box: boundsOf(polys), width, related: refIndex(a.target) });
        break;
      }
      case "check": {
        const r = "target" in a ? rectOf(a.target) : null;
        const [x, y] = r ? [r.x + r.w + 45 + a.size * 0.75, r.y + r.h / 2] : [(a as { x: number }).x, (a as { y: number }).y];
        const polys = shape.check(x, y, a.size, seed);
        shapePart(polys, 1300);
        if (r) context = [r];
        els.push({ id: a.id, kind: "mark", polys, box: boundsOf(polys), width, related: "target" in a ? refIndex(a.target) : [] });
        break;
      }
      case "annotate": {
        const T = targetRect(a.target);
        const size = a.size ?? 40;
        const distance = a.distance ?? 90 + size * 1.5;
        const fontName = a.font ?? style.font;
        const rel = refIndex(a.target);
        const others = elements.filter((e) => !rel.includes(e.index));
        const tries = !a.side || a.side === "auto" ? AUTO_ORDER : [a.side];
        const w = textWidth(size);
        let chosen: { polys: Pt[][]; bounds: Rect; box: Rect; arrow: Pt[][] } | undefined;
        let bestCost = Infinity;
        for (const side of tries) {
          const dir = SIDES[side];
          const [cx, cy] = center(T);
          const tipAt = edgePoint(T, [cx + dir[0] * 1000, cy + dir[1] * 1000], 16);
          const align = dir[0] > 0.3 ? "left" : dir[0] < -0.3 ? "right" : "center";
          const lay = layoutText(a.text, { x: 0, y: 0, size, align, font: fontName, messiness: style.messiness, seed });
          // Put the label's near edge `distance` away from the arrow tip, in the chosen direction.
          const anchor: Pt = [tipAt[0] + dir[0] * distance, tipAt[1] + dir[1] * distance];
          const b = lay.bounds;
          const dx = anchor[0] - (align === "left" ? b.x : align === "right" ? b.x + b.w : b.x + b.w / 2);
          const dy = anchor[1] - (dir[1] < -0.3 ? b.y + b.h : dir[1] > 0.3 ? b.y : b.y + b.h / 2);
          const polys = lay.strokes.map((s) => s.map((p): Pt => [p[0] + dx, p[1] + dy]));
          const bounds = { ...b, x: b.x + dx, y: b.y + dy };
          const box = { ...lay.box, x: lay.box.x + dx, y: lay.box.y + dy };
          const start = edgePoint(grow(bounds, 6), tipAt, 12);
          const arrowPolys = shape.arrow(start, tipAt, seed + 3, dir[0] >= 0 ? 0.18 : -0.18, 18 + width * 1.4);
          const cand = { polys, bounds, box, arrow: arrowPolys };
          const textInk: Inked = { polys, box: bounds, width: w };
          const arrowInk: Inked = { polys: arrowPolys, box: boundsOf(arrowPolys), width };
          // Cost of this side: anything it touches. Drawings the gate checks weigh far more than a
          // backdrop, which the label may cross but should rather not cover.
          let cost = 0;
          for (const e of others) {
            const textHit = strokesTouch(textInk, e, (w + e.width) / 2 + textGap(size) + 6);
            const arrowHit = strokesTouch(arrowInk, e, (width + e.width) / 2 + 8);
            if (!textHit && !arrowHit) continue;
            if (!e.backdrop) cost += 1000;
            else {
              // How many of the label's strokes sit on the backdrop, and whether the arrow crosses it.
              for (const g of polys) if (strokesTouch({ polys: [g], box: boundsOf([g]), width: w }, e, (w + e.width) / 2 + 4)) cost += 2;
              if (arrowHit) cost += 1;
            }
          }
          if (!chosen || cost < bestCost) [chosen, bestCost] = [cand, cost];
          if (cost === 0) break;
        }
        const c = chosen!;
        parts.push({ polys: c.polys, text: true, width: w, speed: size * 30, letter: size });
        shapePart(c.arrow, 1700);
        mark = c.box;
        context = [T];
        els.push({ id: a.id, kind: "text", polys: c.polys, box: c.bounds, markBox: c.box, width: w, size, text: a.text, related: rel });
        els.push({ kind: "mark", polys: c.arrow, box: boundsOf(c.arrow), width, related: rel });
        break;
      }
    }

    if (!parts.length || parts.some((p) => !p.polys.length)) throw new Error(`actions[${ai}] (${a.type}) draws nothing`);
    const box = union(...els.map((e) => e.box));
    if (a.id) {
      named[a.id] = mark ?? box;
      namedIndex[a.id] = ai;
    }
    drawn.push(box);

    // Camera: frame the work and what it refers to when it is off-screen, at the edge, or would
    // show much bigger closer up: the shot follows what is being written.
    let drawStart = t;
    const frame = union(box, ...context);
    const mode: CameraMode = a.camera ?? (held ? "hold" : "auto");
    if (!camSet) {
      cam = fit(grow(frame, 120));
      camSet = true;
    } else if (mode === "auto") {
      let want = fit(grow(frame, 90), 0.12, workZoom);
      if (!inside(frame, view(cam, 0.06)) || want.zoom > cam.zoom * 1.6) {
        // Keep the previous drawing in the shot when that costs little zoom: a heading stays with its pin.
        const prev = drawn.length > 1 ? fit(grow(union(frame, drawn[drawn.length - 2]), 90), 0.12, workZoom) : undefined;
        if (prev && prev.zoom >= want.zoom * 0.75) want = prev;
        const start = Math.max(t, camFree);
        const end = moveCam(want, start);
        drawStart = start + (end - start) * 0.55;
      }
    } else if (mode === "follow") {
      const first = parts[0].polys[0][0];
      if (!inside(grow({ x: first[0], y: first[1], w: 0, h: 0 }, 40), view(cam, 0.2))) {
        const start = Math.max(t, camFree);
        const end = moveCam(aim(first, cam.zoom), start);
        drawStart = start + (end - start) * 0.8;
      }
    }
    const offscreen = mode === "hold" && !inside(box, view(cam, 0));
    for (const e of els) elements.push({ ...e, index: ai, type: a.type, zoom: cam.zoom, ...(offscreen && { offscreen }) });

    // Hand travels to the first stroke while the camera settles.
    const first = parts[0].polys[0][0];
    const travel = tip === null ? 0.55 : clamp(0.12 + dist(tip, first) / 2200, 0.12, 0.6);
    let tt = penTo(first, Math.max(t, drawStart - travel), travel);

    // Timings at hand speed 1, then scaled as one: dur fits them, speed divides them.
    const all = parts.flatMap((p) => p.polys.map((pts) => ({ pts, p })));
    const plan = all.map(({ pts, p }, i) => {
      const cum = cumulative(pts);
      const len = cum[cum.length - 1];
      const next = all[i + 1];
      let hop = 0;
      if (next) {
        const gap = dist(pts[pts.length - 1], next.pts[0]);
        hop = p.text && next.p === p ? clamp(0.025 + gap / (p.letter! * 35), 0.025, 0.25) : clamp(0.08 + gap / 2500, 0.08, 0.3);
      }
      return { pts, p, cum, len, d: Math.max(p.text ? 0.05 : 0.18, len / p.speed), hop };
    });
    const natural = plan.reduce((sum, s) => sum + s.d + s.hop, 0);
    const k = a.dur !== undefined ? a.dur / natural : 1 / ((a.speed ?? 1) * style.handSpeed);

    let soundStart = tt;
    const firstStroke = strokes.length;
    plan.forEach(({ pts, p, cum, len, d, hop }, i) => {
      d *= k;
      strokes.push({ pts, cum, len, t0: tt, t1: tt + d, color, width: p.width, text: p.text });
      pen.push({ t0: tt, t1: tt + d, kind: "draw", stroke: strokes.length - 1 });
      tt += d;
      tip = pts[pts.length - 1];
      const next = plan[i + 1];
      if (next) {
        const hopDur = hop * k;
        // A lift longer than a letter gap is audible, and every lift ends a line's drag.
        if (!p.text || !next.p.text || hopDur > 0.12) {
          sounds.push({ t0: soundStart, t1: tt, kind: p.text ? "write" : "line" });
          soundStart = tt + hopDur;
        }
        tt = penTo(next.pts[0], tt, hopDur);
      }
    });
    sounds.push({ t0: soundStart, t1: tt, kind: plan[plan.length - 1].p.text ? "write" : "line" });
    if (mode === "follow" && camSet) followPen(strokes.slice(firstStroke));
    beat(tt, a.id);
    t = tt + (a.gap ?? 0.35);
  }

  restPen(t);
  const contentEnd = Math.max(t, camFree, ...pointers.map((p) => p.t1));
  const narrationEnd = Math.max(0, ...cues.map((c) => c.end), ...fileCues.map((c) => c.end), narr.duration !== undefined ? offset + narr.duration : 0);
  const fixedEnd = video.end !== undefined ? seconds(video.end) : undefined;
  const duration = fixedEnd ?? Math.max(contentEnd + (opt.tail ?? 2.5), narrationEnd + 1);
  return {
    strokes,
    pen,
    cams,
    cam0: cams[0]?.from ?? cam,
    pointers,
    sounds,
    freezes,
    cues,
    captions: narr.captions ?? false,
    duration,
    contentEnd,
    narrationEnd,
    fixedEnd,
    width: W,
    height: H,
    fps: video.fps,
    style,
    elements,
    beats,
  };
}
