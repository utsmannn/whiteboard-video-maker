// Draws a face from its 68 landmarks (the iBUG 300-W layout) the way a sketch artist would:
// a few clean curves for the jaw, brows, eyes, nose and mouth instead of every crease.
import type { Pt } from "./trace";

const mean = (p: Pt[]): Pt => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** A Catmull-Rom curve through the points, as a polyline. */
function spline(p: Pt[], closed = false, steps = 8): Pt[] {
  const n = p.length;
  const at = (i: number) => (closed ? p[(i + n) % n] : p[Math.max(0, Math.min(n - 1, i))]);
  const out: Pt[] = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let s = 0; s < steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t;
      const f = (k: 0 | 1) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3);
      out.push([f(0), f(1)]);
    }
  }
  out.push(closed ? out[0] : p[n - 1]);
  return out;
}

/** A filled dot drawn the way a hand does it: a spiral in to the centre. */
function dot(c: Pt, r: number): Pt[] {
  return Array.from({ length: 29 }, (_, i) => {
    const t = i / 28, a = t * 4 * Math.PI;
    return [c[0] + r * (1 - t) * Math.cos(a), c[1] + r * (1 - t) * Math.sin(a)];
  });
}

/**
 * The jaw, brows, eyes with pupils, nose and mouth, in the order a hand would draw them.
 * `seen` says whether the photo has an edge near a point: smile lines are drawn only where it shows them.
 */
export function faceStrokes(f: Pt[], seen: (p: Pt) => boolean = () => true): Pt[][] {
  const P = (...i: number[]) => i.map((k) => f[k]);
  const nw = dist(f[31], f[35]), nh = dist(f[27], f[33]);
  const up: Pt = [(f[27][0] - f[33][0]) / nh, (f[27][1] - f[33][1]) / nh];
  const side: Pt = [-up[1], up[0]];
  // Offsets in the face's own frame, so a tilted head keeps its nose upright.
  const at = (p: Pt, s: number, u: number): Pt => [p[0] + side[0] * s + up[0] * u, p[1] + side[1] * s + up[1] * u];
  const eye = (i: number[]) => {
    const lid = P(...i);
    const h = (dist(lid[1], lid[5]) + dist(lid[2], lid[4])) / 2;
    return [spline(lid, true), dot(mean(lid), Math.max(0.8, Math.min(h * 0.45, dist(lid[0], lid[3]) * 0.16)))];
  };
  const left = side[0] > 0 ? -1 : 1;
  const nose = spline([
    at(f[31], left * 0.04 * nw, 0.26 * nh), at(f[31], left * 0.14 * nw, 0.07 * nh), f[31],
    ...P(32, 33, 34),
    f[35], at(f[35], -left * 0.14 * nw, 0.07 * nh), at(f[35], -left * 0.04 * nw, 0.26 * nh),
  ]);
  // A brow is a band, not a hairline: draw its upper and lower edge as one loop.
  const brow = (i: number[]) => {
    const b = P(...i), t = 0.07 * nh;
    const taper = (k: number) => t * (k === 0 ? 0.25 : k === b.length - 1 ? 0.15 : 1);
    return spline([...b.map((p, k) => at(p, 0, taper(k) * 0.4)), ...b.map((p, k) => at(p, 0, -taper(k) * 0.6)).reverse()], true, 6);
  };
  // Smile lines start at the nostril wings and stop well above the mouth: lower down they read as a moustache.
  const fold = (wing: number, s: number) => spline([at(f[wing], s * 0.3 * nw, 0.15 * nh), at(f[wing], s * 0.5 * nw, -0.08 * nh), at(f[wing], s * 0.55 * nw, -0.28 * nh)]);
  // One smile line alone reads as a scar, so both are drawn or neither.
  const folds = [fold(31, left), fold(35, -left)];
  const shown = folds.flat().filter(seen).length >= folds.flat().length * 0.4;
  return [
    spline(P(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16)),
    brow([17, 18, 19, 20, 21]),
    brow([22, 23, 24, 25, 26]),
    ...eye([36, 37, 38, 39, 40, 41]),
    ...eye([42, 43, 44, 45, 46, 47]),
    nose,
    ...(shown ? folds : []),
    spline(P(48, 61, 62, 63, 54)),
    spline(P(58, 57, 56)),
  ];
}

/** The face from the jaw up to just above the brows: the edge trace leaves this to the landmarks. */
export function faceArea(f: Pt[]): Pt[] {
  const c = mean(f);
  const em = dist(mean(f.slice(36, 48)), mean(f.slice(48, 68)));
  const grow = (p: Pt, k: number): Pt => [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k];
  return [...f.slice(0, 17).map((p) => grow(p, 1.06)), ...f.slice(17, 27).reverse().map((p) => grow([p[0], p[1] - 0.17 * em], 1.04))];
}

export function inside(poly: Pt[], [x, y]: Pt): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** The parts of each stroke outside every area, dropping pieces shorter than `minLength`. */
export function clip(strokes: Pt[][], areas: Pt[][], minLength: number): Pt[][] {
  const out: Pt[][] = [];
  for (const s of strokes) {
    let run: Pt[] = [];
    const flush = () => {
      let len = 0;
      for (let i = 1; i < run.length; i++) len += dist(run[i], run[i - 1]);
      if (run.length > 1 && len >= minLength) out.push(run);
      run = [];
    };
    for (const p of s) {
      if (areas.some((a) => inside(a, p))) flush();
      else run.push(p);
    }
    flush();
  }
  return out;
}
