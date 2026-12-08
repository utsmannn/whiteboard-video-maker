export type Pt = [number, number];
export type Rect = { x: number; y: number; w: number; h: number };

export const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const lerpPt = (a: Pt, b: Pt, t: number): Pt => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function cumulative(pts: Pt[]): number[] {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return cum;
}

function indexAt(cum: number[], len: number): number {
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= len) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function pointAt(pts: Pt[], cum: number[], len: number): Pt {
  if (pts.length === 1 || len <= 0) return pts[0];
  const total = cum[cum.length - 1];
  if (len >= total) return pts[pts.length - 1];
  const i = indexAt(cum, len);
  const seg = cum[i + 1] - cum[i];
  return lerpPt(pts[i], pts[i + 1], seg === 0 ? 0 : (len - cum[i]) / seg);
}

/** The polyline from its start up to arc length `len`. */
export function slice(pts: Pt[], cum: number[], len: number): Pt[] {
  const total = cum[cum.length - 1];
  if (len >= total) return pts;
  if (len <= 0) return [pts[0], pts[0]];
  const i = indexAt(cum, len);
  return [...pts.slice(0, i + 1), pointAt(pts, cum, len)];
}

export function boundsOf(polys: Pt[][]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function union(...rs: Rect[]): Rect {
  const x0 = Math.min(...rs.map((r) => r.x));
  const y0 = Math.min(...rs.map((r) => r.y));
  const x1 = Math.max(...rs.map((r) => r.x + r.w));
  const y1 = Math.max(...rs.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const center = (r: Rect): Pt => [r.x + r.w / 2, r.y + r.h / 2];
export const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });

/** Where the ray from the centre of `r` toward `toward` leaves `r` grown by `gap`. */
export function edgePoint(r: Rect, toward: Pt, gap: number): Pt {
  const [cx, cy] = center(r);
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  const hw = r.w / 2 + gap;
  const hh = r.h / 2 + gap;
  const s = 1 / Math.max(Math.abs(dx) / hw, Math.abs(dy) / hh, 1e-9);
  return [cx + dx * s, cy + dy * s];
}

/** Corner-cutting smoothing: rounds the sharp joints of single-stroke glyphs. */
export function chaikin(pts: Pt[], iterations = 1): Pt[] {
  let out = pts;
  for (let k = 0; k < iterations; k++) {
    if (out.length < 3) return out;
    const next: Pt[] = [out[0]];
    for (let i = 0; i < out.length - 1; i++) {
      next.push(lerpPt(out[i], out[i + 1], 0.25), lerpPt(out[i], out[i + 1], 0.75));
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

export const toPath = (pts: Pt[]) =>
  pts.length === 0 ? "" : "M" + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("L");
