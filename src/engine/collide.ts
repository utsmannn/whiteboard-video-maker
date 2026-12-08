// Stroke-to-stroke distance between drawings: used by the gate to refuse collisions
// and by annotate to find a free spot for its label.
import { Pt, Rect, grow } from "./geometry";

export type Inked = { polys: Pt[][]; box: Rect; width: number };

export const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const containsPt = (r: Rect, p: Pt) => p[0] >= r.x && p[0] <= r.x + r.w && p[1] >= r.y && p[1] <= r.y + r.h;

const sampleCache = new WeakMap<Inked, Map<number, Pt[]>>();

/** Points along every segment, at most `step` apart, so long straight strokes are not skipped. */
function samples(e: Inked, step: number): Pt[] {
  let byStep = sampleCache.get(e);
  if (!byStep) sampleCache.set(e, (byStep = new Map()));
  const hit = byStep.get(step);
  if (hit) return hit;
  const out: Pt[] = [];
  for (const p of e.polys) {
    out.push(p[0]);
    for (let i = 1; i < p.length; i++) {
      const [ax, ay] = p[i - 1];
      const [bx, by] = p[i];
      const n = Math.ceil(Math.hypot(bx - ax, by - ay) / step);
      for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
    }
  }
  byStep.set(step, out);
  return out;
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** First place where the ink of a comes within d of the ink of b, if any. */
export function strokesTouch(a: Inked, b: Inked, d: number): Pt | undefined {
  const zone = grow(b.box, d);
  if (!intersects(grow(a.box, d), zone)) return undefined;
  for (const q of samples(a, Math.max(2, d * 0.9))) {
    if (!containsPt(zone, q)) continue;
    for (const pb of b.polys) for (let k = 0; k < pb.length - 1; k++) if (segDist(q, pb[k], pb[k + 1]) < d) return q;
  }
  return undefined;
}

/** Clear space a text wants around its strokes, beyond the stroke widths. */
export const textGap = (size: number) => Math.max(5, size * 0.13);
