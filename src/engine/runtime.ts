// Per-frame evaluation of a compiled timeline: where the camera is, how much of each
// stroke is inked, and where the marker tip is.
import { Easing } from "remotion";
import { Pt, clamp, lerp, slice, toPath } from "./geometry";
import { noise1D } from "./random";
import type { Cam, Stroke, Timeline } from "./timeline";

const camEase = Easing.bezier(0.45, 0, 0.18, 1);
const sine = (u: number) => 0.5 - Math.cos(Math.PI * u) / 2;
const hopEase = Easing.bezier(0.4, 0, 0.3, 1);

export function strokeProgress(s: Stroke, t: number): number {
  if (t <= s.t0) return 0;
  if (t >= s.t1) return 1;
  const u = (t - s.t0) / (s.t1 - s.t0);
  // Writing keeps a steady pace; shapes speed up and slow down like an arm swing.
  return s.text ? u * 0.65 + sine(u) * 0.35 : sine(u);
}

const pathCache = new WeakMap<Stroke, string>();
export function strokePath(s: Stroke, t: number): string | null {
  const p = strokeProgress(s, t);
  if (p <= 0) return null;
  if (p >= 1) {
    let d = pathCache.get(s);
    if (!d) pathCache.set(s, (d = toPath(s.pts)));
    return d;
  }
  return toPath(slice(s.pts, s.cum, p * s.len));
}

/** The planned camera, before handheld motion. */
function plannedCam(tl: Timeline, t: number): Cam {
  let c = tl.cam0;
  for (const m of tl.cams) {
    if (t < m.t0) break;
    if (t >= m.t1) {
      c = m.to;
      continue;
    }
    const u = (t - m.t0) / (m.t1 - m.t0);
    const a = m.from;
    const b = m.to;
    if (m.ease === "linear") return { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), zoom: Math.exp(lerp(Math.log(a.zoom), Math.log(b.zoom), u)) };
    const e = camEase(u);
    // Long pans pull back a little in the middle, the way an operator keeps context.
    const travel = (Math.hypot(b.x - a.x, b.y - a.y) * Math.min(a.zoom, b.zoom)) / tl.width;
    const pull = 1 - Math.min(0.14, travel * 0.12) * Math.sin(Math.PI * u);
    return {
      x: lerp(a.x, b.x, e),
      y: lerp(a.y, b.y, e),
      zoom: Math.exp(lerp(Math.log(a.zoom), Math.log(b.zoom), e)) * pull,
    };
  }
  return c;
}

/** Where the marker tip is in world space; null while it rests outside the frame. */
function penWorld(tl: Timeline, t: number): Pt | null {
  const segs = tl.pen;
  let lo = 0;
  let hi = segs.length - 1;
  let i = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid].t0 <= t) {
      i = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (i < 0) return null;
  const s = segs[i];
  if (s.kind === "draw") {
    const st = tl.strokes[s.stroke];
    return slice(st.pts, st.cum, strokeProgress(st, t) * st.len).at(-1)!;
  }
  if (t >= s.t1) return s.to;
  if (!s.from || !s.to) return null;
  const e = hopEase((t - s.t0) / (s.t1 - s.t0));
  return [lerp(s.from[0], s.to[0], e), lerp(s.from[1], s.to[1], e)];
}

const n1 = noise1D(11);
const n2 = noise1D(23);
const n3 = noise1D(37);
const n4 = noise1D(41);
const n5 = noise1D(53);

export type LiveCam = Cam & { rot: number };

/** 1 inside a freeze span, easing to 0 over 0.4 s at its edges. */
function frozen(tl: Timeline, t: number): number {
  let w = 0;
  for (const f of tl.freezes) {
    const edge = Math.min(0.4, (f.t1 - f.t0) / 2);
    if (t <= f.t0 - edge || t >= f.t1 + edge) continue;
    const u = t < f.t0 ? (t - (f.t0 - edge)) / edge : t > f.t1 ? (f.t1 + edge - t) / edge : 1;
    w = Math.max(w, sine(clamp(u, 0, 1)));
  }
  return w;
}

/** The camera as filmed: planned path, a lazy drift toward the pen, and handheld breathing. */
export function cameraAt(tl: Timeline, t: number): LiveCam {
  const c = plannedCam(tl, t);
  let fx = 0;
  let fy = 0;
  let wsum = 0;
  for (let k = 0; k < 12; k++) {
    const tk = t - k * 0.1;
    const w = 12 - k;
    const p = tk >= 0 ? penWorld(tl, tk) : null;
    fx += (p ? p[0] - c.x : 0) * w;
    fy += (p ? p[1] - c.y : 0) * w;
    wsum += w;
  }
  // During a frozen stop the operator holds the camera dead still.
  const live = 1 - frozen(tl, t);
  const lim = 70 / c.zoom;
  const follow = 0.07;
  const shakeX = (n1(t * 0.3) * 10 + n2(t * 1.3) * 2) / c.zoom;
  const shakeY = (n3(t * 0.27) * 8 + n4(t * 1.1) * 2) / c.zoom;
  return {
    x: c.x + (clamp((fx / wsum) * follow, -lim, lim) + shakeX) * live,
    y: c.y + (clamp((fy / wsum) * follow, -lim, lim) + shakeY) * live,
    zoom: c.zoom * (1 + n5(t * 0.18) * 0.012 * live),
    rot: n4(t * 0.21 + 9) * 0.25 * live,
  };
}

export function toScreen(p: Pt, c: LiveCam, W: number, H: number): Pt {
  const a = (c.rot * Math.PI) / 180;
  const x = (p[0] - c.x) * c.zoom;
  const y = (p[1] - c.y) * c.zoom;
  return [W / 2 + x * Math.cos(a) - y * Math.sin(a), H / 2 + x * Math.sin(a) + y * Math.cos(a)];
}

export const cameraTransform = (c: LiveCam, W: number, H: number) =>
  `translate(${W / 2} ${H / 2}) rotate(${c.rot}) scale(${c.zoom}) translate(${-c.x} ${-c.y})`;

/** Seconds from t to the nearest moment the marker touches the board (0 while drawing). */
function airTime(tl: Timeline, t: number): number {
  let best = Infinity;
  for (const s of tl.strokes) {
    if (s.t0 > t + 1) break;
    if (t >= s.t0 && t <= s.t1) return 0;
    best = Math.min(best, Math.abs(t - s.t1), Math.abs(s.t0 - t));
  }
  return best;
}

export type PenView = { x: number; y: number; lift: number; tilt: number; color: string; visible: boolean };

const REST: Pt = [2250, 1500];

function penScreenRaw(tl: Timeline, t: number, c: LiveCam): Pt {
  const segs = tl.pen;
  let i = -1;
  for (let k = 0; k < segs.length && segs[k].t0 <= t; k++) i = k;
  if (i < 0) return REST;
  const s = segs[i];
  if (s.kind === "move" && t < s.t1 && (!s.from || !s.to)) {
    const a = s.from ? toScreen(s.from, c, tl.width, tl.height) : REST;
    const b = s.to ? toScreen(s.to, c, tl.width, tl.height) : REST;
    const e = Easing.inOut(Easing.cubic)((t - s.t0) / (s.t1 - s.t0));
    return [lerp(a[0], b[0], e), lerp(a[1], b[1], e)];
  }
  const w = penWorld(tl, t);
  return w ? toScreen(w, c, tl.width, tl.height) : REST;
}

export function penAt(tl: Timeline, t: number, c: LiveCam, cPrev: LiveCam, dt: number): PenView {
  const [x, y] = penScreenRaw(tl, t, c);
  const [px] = penScreenRaw(tl, t - dt, cPrev);
  const air = airTime(tl, t);
  const lift = clamp(air / 0.14, 0, 1);
  // Idle hover: a hand never holds perfectly still.
  const hover = lift * 3;
  // The marker in hand: the stroke being drawn, else the next one within a second (picked up
  // on the way), else the last one used.
  const active =
    tl.strokes.find((s) => s.t0 <= t && t <= s.t1) ?? tl.strokes.find((s) => s.t0 > t && s.t0 <= t + 1) ?? [...tl.strokes].reverse().find((s) => s.t1 < t);
  return {
    x: x + n1(t * 1.7 + 5) * hover,
    y: y + n2(t * 1.5 + 2) * hover,
    lift,
    tilt: clamp((x - px) * 0.08, -7, 7),
    color: active?.color ?? tl.strokes[0]?.color ?? "#222",
    visible: x < tl.width + 400 && y < tl.height + 600,
  };
}
