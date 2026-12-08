// Hand-drawn primitives. Every shape is a list of strokes (polylines) in the order a
// person would draw them, sampled densely enough that the marker tip can follow them.
import { Pt, Rect, chaikin, cumulative, dist, lerpPt, pointAt } from "./geometry";
import { noise1D, rng } from "./random";

const STEP = 5;

/** Resample to an even spacing, then push points sideways with low-frequency noise. */
export function wobble(pts: Pt[], seed: number, amp: number, wavelength = 140): Pt[] {
  const cum = cumulative(pts);
  const total = cum[cum.length - 1];
  const n = Math.max(2, Math.ceil(total / STEP));
  const nz = noise1D(seed);
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const l = (i / n) * total;
    const p = pointAt(pts, cum, l);
    const q = pointAt(pts, cum, Math.min(total, l + 1));
    const back = pointAt(pts, cum, Math.max(0, l - 1));
    const tx = q[0] - back[0];
    const ty = q[1] - back[1];
    const tl = Math.hypot(tx, ty) || 1;
    const k = nz(l / wavelength) * amp;
    out.push([p[0] - (ty / tl) * k, p[1] + (tx / tl) * k]);
  }
  return out;
}

function quad(a: Pt, c: Pt, b: Pt, n: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
  return out;
}

/** A slightly bowed line, as a hand pulls it. */
export function line(a: Pt, b: Pt, seed: number, bow?: number): Pt[] {
  const r = rng(seed);
  const len = dist(a, b);
  const k = bow ?? (r() - 0.5) * 0.04;
  const m = lerpPt(a, b, 0.5);
  const c: Pt = [m[0] - ((b[1] - a[1]) / len) * k * len, m[1] + ((b[0] - a[0]) / len) * k * len];
  return wobble(quad(a, c, b, Math.max(8, Math.ceil(len / 20))), seed + 1, Math.min(2.2, len * 0.006));
}

/** One continuous stroke around the box, ending a little past where it started. */
export function rect(rc: Rect, seed: number): Pt[][] {
  const r = rng(seed);
  const j = () => (r() - 0.5) * 8;
  const tl: Pt = [rc.x + j(), rc.y + j()];
  const tr: Pt = [rc.x + rc.w + j(), rc.y + j()];
  const br: Pt = [rc.x + rc.w + j(), rc.y + rc.h + j()];
  const bl: Pt = [rc.x + j(), rc.y + rc.h + j()];
  const start = lerpPt(tl, tr, 0.04);
  const over = lerpPt(tl, tr, 0.04 + 0.05 + r() * 0.06);
  const corners: Pt[] = [start, tr, br, bl, tl, over];
  const pts: Pt[] = [];
  for (let i = 0; i < corners.length - 1; i++) {
    const seg = line(corners[i], corners[i + 1], seed + 10 + i, (r() - 0.5) * 0.025);
    pts.push(...(i === 0 ? seg : seg.slice(1)));
  }
  return [chaikin(pts, 2)];
}

/** An ellipse drawn in one go, overshooting its start and drifting inward. */
export function ellipse(cx: number, cy: number, rx: number, ry: number, seed: number, overshoot = 0.35): Pt[][] {
  const r = rng(seed);
  const nz = noise1D(seed + 3);
  const a0 = -2.4 + (r() - 0.5) * 0.5;
  const sweep = Math.PI * 2 + overshoot;
  const n = Math.ceil(((rx + ry) * sweep) / STEP / 1.5);
  const tilt = (r() - 0.5) * 0.12;
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = a0 + t * sweep;
    const k = 1 + nz(t * 5) * 0.035 - t * 0.05;
    const x = Math.cos(a) * rx * k;
    const y = Math.sin(a) * ry * k;
    pts.push([cx + x * Math.cos(tilt) - y * Math.sin(tilt), cy + x * Math.sin(tilt) + y * Math.cos(tilt)]);
  }
  return [pts];
}

/** A curved shaft, then the head as a separate stroke (wing, tip, wing). */
export function arrow(a: Pt, b: Pt, seed: number, curve = 0, head = 26): Pt[][] {
  const len = dist(a, b);
  const m = lerpPt(a, b, 0.5);
  const nx = -(b[1] - a[1]) / len;
  const ny = (b[0] - a[0]) / len;
  const c: Pt = [m[0] + nx * curve * len, m[1] + ny * curve * len];
  const shaft = wobble(quad(a, c, b, Math.max(10, Math.ceil(len / 15))), seed, Math.min(2, len * 0.005));
  const end = shaft[shaft.length - 1];
  const back = shaft[Math.max(0, shaft.length - 6)];
  const ang = Math.atan2(end[1] - back[1], end[0] - back[0]);
  const r = rng(seed + 5);
  const spread = 0.5 + (r() - 0.5) * 0.12;
  const h = head * (0.9 + r() * 0.2);
  const w1: Pt = [end[0] - Math.cos(ang - spread) * h, end[1] - Math.sin(ang - spread) * h];
  const w2: Pt = [end[0] - Math.cos(ang + spread) * h, end[1] - Math.sin(ang + spread) * h];
  const headPts = [...line(w1, end, seed + 6, 0.02), ...line(end, w2, seed + 7, -0.02).slice(1)];
  return [shaft, headPts];
}

/** A quick underline: slightly rising, sometimes with a return flick. */
export function underline(rc: Rect, seed: number, twice = false): Pt[][] {
  const r = rng(seed);
  const y = rc.y + rc.h + Math.max(10, rc.h * 0.18);
  const a: Pt = [rc.x - 10, y + 4 + r() * 4];
  const b: Pt = [rc.x + rc.w + 14, y - 4 - r() * 4];
  const first = line(a, b, seed, 0.015);
  if (!twice) return [first];
  const c: Pt = [rc.x + rc.w * 0.08, y + 14];
  return [[...first, ...line(b, c, seed + 9, 0.02).slice(1)]];
}

export function circleAround(rc: Rect, seed: number, pad = 28): Pt[][] {
  return ellipse(rc.x + rc.w / 2, rc.y + rc.h / 2, rc.w / 2 + pad * 1.6, rc.h / 2 + pad * 1.2, seed, 0.45);
}

export function check(x: number, y: number, size: number, seed: number): Pt[][] {
  const a: Pt = [x - size * 0.45, y - size * 0.05];
  const b: Pt = [x - size * 0.1, y + size * 0.35];
  const c: Pt = [x + size * 0.55, y - size * 0.5];
  return [[...line(a, b, seed, 0.03), ...line(b, c, seed + 1, -0.05).slice(1)]];
}
