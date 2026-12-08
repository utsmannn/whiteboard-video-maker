// Vector sources for the path action: SVG path data, SVG files and GeoJSON, all turned
// into polylines (one per stroke), then placed, filtered and simplified for the board.
import { parsePath, reduceInstructions } from "@remotion/paths";
import { Pt, Rect, boundsOf } from "./geometry";

// ---------------------------------------------------------------------------- matrices

/** [a, b, c, d, e, f] as in SVG: x' = a x + c y + e, y' = b x + d y + f. */
type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Matrix, [x, y]: Pt): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** An SVG transform attribute; unknown functions are ignored. */
export function parseTransform(s: string | undefined): Matrix {
  let m = IDENTITY;
  if (!s) return m;
  for (const [, fn, args] of s.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const v = args.split(/[\s,]+/).filter(Boolean).map(Number);
    const rad = ((v[0] ?? 0) * Math.PI) / 180;
    let t: Matrix = IDENTITY;
    if (fn === "matrix" && v.length === 6) t = v as Matrix;
    else if (fn === "translate") t = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
    else if (fn === "scale") t = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
    else if (fn === "rotate") {
      const r: Matrix = [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0];
      t = v.length >= 3 ? mul(mul([1, 0, 0, 1, v[1], v[2]], r), [1, 0, 0, 1, -v[1], -v[2]]) : r;
    } else if (fn === "skewX") t = [1, 0, Math.tan(rad), 1, 0, 0];
    else if (fn === "skewY") t = [1, Math.tan(rad), 0, 1, 0, 0];
    if (t.some((x) => !Number.isFinite(x))) continue;
    m = mul(m, t);
  }
  return m;
}

// ---------------------------------------------------------------------------- path data

/** SVG path data to polylines in its own units. Curves are cut into pieces about `step` long. */
export function flattenPath(d: string, step?: number): Pt[][] {
  const ins = reduceInstructions(parsePath(d));
  if (step === undefined) {
    // Fine enough for the largest feature: a 1500th of the drawing's size.
    const ctrl: Pt[] = [];
    for (const i of ins) if (i.type !== "Z") ctrl.push([i.x, i.y]);
    const b = boundsOf([ctrl]);
    step = Math.max(Math.hypot(b.w, b.h) / 1500, 1e-6);
  }
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  let start: Pt = [0, 0];
  let at: Pt = [0, 0];
  const flush = () => {
    if (cur.length > 1) out.push(cur);
    cur = [];
  };
  for (const i of ins) {
    if (i.type === "M") {
      flush();
      at = start = [i.x, i.y];
      cur = [at];
    } else if (i.type === "L") {
      at = [i.x, i.y];
      cur.push(at);
    } else if (i.type === "C") {
      const p0 = at;
      const p1: Pt = [i.cp1x, i.cp1y];
      const p2: Pt = [i.cp2x, i.cp2y];
      const p3: Pt = [i.x, i.y];
      const est = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) + Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
      const n = Math.min(200, Math.max(2, Math.ceil(est / step)));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const u = 1 - t;
        cur.push([
          u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
          u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
        ]);
      }
      at = p3;
    } else if (i.type === "Z") {
      if (cur.length && (at[0] !== start[0] || at[1] !== start[1])) cur.push(start);
      at = start;
      flush();
      cur = [start];
    }
  }
  flush();
  return out;
}

/** Polylines back to compact path data ("M x y L ..."), rounded to `decimals`. */
export function polysToD(polys: Pt[][], decimals: number): string {
  const f = (n: number) => {
    const s = n.toFixed(decimals);
    return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
  };
  return polys.map((p) => `M${f(p[0][0])} ${f(p[0][1])}` + p.slice(1).map((q) => `L${f(q[0])} ${f(q[1])}`).join("")).join("");
}

/** Decimals that keep a drawing of this size accurate to about a 20000th. */
export const precisionFor = (polys: Pt[][]) => {
  const b = boundsOf(polys);
  return Math.max(0, Math.min(6, Math.ceil(-Math.log10(Math.max(Math.hypot(b.w, b.h), 1e-9) / 20000))));
};

// ---------------------------------------------------------------------------- simplify

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Douglas-Peucker: drop points that sit within `tol` of the line through their neighbours. */
export function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3 || tol <= 0) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let far = 0;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(pts[i], pts[a], pts[b]);
      if (d > far) [far, worst] = [d, i];
    }
    if (far > tol && worst > 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  // A closed ring whose ends coincide would collapse to a line: keep its farthest point.
  const out = pts.filter((_, i) => keep[i]);
  if (out.length === 2 && pts.length > 3 && Math.hypot(out[0][0] - out[1][0], out[0][1] - out[1][1]) < tol) {
    let far = 0;
    let fi = 1;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
      if (d > far) [far, fi] = [d, i];
    }
    return [pts[0], pts[fi], pts[pts.length - 1]];
  }
  return out;
}

// ---------------------------------------------------------------------------- SVG files

const SKIP = new Set(["defs", "clipPath", "mask", "symbol", "pattern", "marker", "title", "desc", "style", "metadata", "script", "text", "linearGradient", "radialGradient", "filter"]);

function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = m[2] ?? m[3];
  return out;
}

const nums = (s: string | undefined) => (s ?? "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
const len = (s: string | undefined, fallback = 0) => {
  const n = parseFloat(s ?? "");
  return Number.isFinite(n) ? n : fallback;
};

function ellipsePts(cx: number, cy: number, rx: number, ry: number): Pt[] {
  const n = 64;
  return Array.from({ length: n + 1 }, (_, k) => [cx + rx * Math.cos((k / n) * 2 * Math.PI), cy + ry * Math.sin((k / n) * 2 * Math.PI)] as Pt);
}

/**
 * The strokes of an SVG file: path, polygon, polyline, line, rect, circle and ellipse, with
 * transforms applied. Text, gradients and anything inside defs, masks or clip paths are left out.
 */
export function svgToPolys(text: string): { polys: Pt[][]; problems: string[]; skipped: string[] } {
  const polys: Pt[][] = [];
  const problems: string[] = [];
  const skipped = new Set<string>();
  const src = text.replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  if (!/<svg[\s>]/i.test(src)) return { polys, problems: ["it is not an SVG file (no <svg> element)"], skipped: [] };
  const stack: { tag: string; m: Matrix; skip: boolean }[] = [{ tag: "#root", m: IDENTITY, skip: false }];
  for (const tag of src.matchAll(/<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g)) {
    const [, closing, rawName, rest, selfClosing] = tag;
    const name = rawName.replace(/^svg:/, "");
    if (closing) {
      for (let k = stack.length - 1; k > 0; k--)
        if (stack[k].tag === name) {
          stack.length = k;
          break;
        }
      continue;
    }
    const top = stack[stack.length - 1];
    const a = attrs(rest);
    const hidden = a.display === "none" || a.visibility === "hidden" || /display\s*:\s*none/.test(a.style ?? "");
    const m = mul(top.m, parseTransform(a.transform));
    const skip = top.skip || hidden || SKIP.has(name);
    if (!selfClosing && !["path", "polygon", "polyline", "line", "rect", "circle", "ellipse"].includes(name)) {
      stack.push({ tag: name, m, skip });
      continue;
    }
    if (skip) continue;
    let local: Pt[][] = [];
    try {
      switch (name) {
        case "path":
          if (a.d) local = flattenPath(a.d);
          break;
        case "polygon":
        case "polyline": {
          const v = nums(a.points);
          const pts: Pt[] = [];
          for (let k = 0; k + 1 < v.length; k += 2) pts.push([v[k], v[k + 1]]);
          if (name === "polygon" && pts.length > 2) pts.push(pts[0]);
          if (pts.length > 1) local = [pts];
          break;
        }
        case "line":
          local = [[[len(a.x1), len(a.y1)], [len(a.x2), len(a.y2)]]];
          break;
        case "rect": {
          const [x, y, w, h] = [len(a.x), len(a.y), len(a.width), len(a.height)];
          if (w > 0 && h > 0) local = [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]];
          break;
        }
        case "circle":
          if (len(a.r) > 0) local = [ellipsePts(len(a.cx), len(a.cy), len(a.r), len(a.r))];
          break;
        case "ellipse":
          if (len(a.rx) > 0 && len(a.ry) > 0) local = [ellipsePts(len(a.cx), len(a.cy), len(a.rx), len(a.ry))];
          break;
        default:
          skipped.add(name);
      }
    } catch (e) {
      problems.push(`<${name}${a.id ? ` id="${a.id}"` : ""}>: ${(e as Error).message}`);
    }
    for (const p of local) polys.push(p.map((q) => apply(m, q)));
  }
  for (const t of src.matchAll(/<(text|image|use)\b/g)) skipped.add(t[1]);
  return { polys, problems, skipped: [...skipped] };
}

// ---------------------------------------------------------------------------- GeoJSON

/**
 * Outlines and lines of a GeoJSON file (Polygon, MultiPolygon, LineString, MultiLineString),
 * projected flat: x = longitude scaled by the cosine of the middle latitude, y = -latitude.
 * Good for a country or a region; not for the whole globe.
 */
export function geojsonToPolys(text: string): { polys: Pt[][]; problems: string[] } {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    return { polys: [], problems: [`it is not valid JSON: ${(e as Error).message}`] };
  }
  const rings: [number, number][][] = [];
  const problems: string[] = [];
  const geometry = (g: { type?: string; coordinates?: unknown; geometries?: unknown[] } | null | undefined) => {
    if (!g || typeof g !== "object") return;
    const c = g.coordinates as never;
    switch (g.type) {
      case "Polygon":
        rings.push(...(c as [number, number][][]));
        break;
      case "MultiPolygon":
        for (const poly of c as [number, number][][][]) rings.push(...poly);
        break;
      case "LineString":
        rings.push(c as [number, number][]);
        break;
      case "MultiLineString":
        rings.push(...(c as [number, number][][]));
        break;
      case "GeometryCollection":
        for (const x of g.geometries ?? []) geometry(x as never);
        break;
    }
  };
  const walk = (o: { type?: string; features?: unknown[]; geometry?: unknown } | null) => {
    if (!o || typeof o !== "object") return;
    if (o.type === "FeatureCollection") for (const f of o.features ?? []) walk(f as never);
    else if (o.type === "Feature") geometry(o.geometry as never);
    else geometry(o as never);
  };
  walk(doc as never);
  const valid = rings.filter((r) => Array.isArray(r) && r.length > 1 && r.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])));
  if (valid.length < rings.length) problems.push(`${rings.length - valid.length} rings have unreadable coordinates and were left out`);
  if (!valid.length) return { polys: [], problems: [...problems, "it has no Polygon, MultiPolygon, LineString or MultiLineString geometry"] };
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of valid) for (const [, lat] of r) [lo, hi] = [Math.min(lo, lat), Math.max(hi, lat)];
  const k = Math.cos((((lo + hi) / 2) * Math.PI) / 180);
  return { polys: valid.map((r) => r.map(([lon, lat]) => [lon * k, -lat] as Pt)), problems };
}

// ---------------------------------------------------------------------------- placing

export type Placement = {
  x?: number;
  y?: number;
  /** Fit inside this box, centred on (x, y). */
  w?: number;
  h?: number;
  scale?: number;
  /** Leave out pieces smaller than this (board px, longest side). */
  minSize?: number;
  /** Keep only the N biggest pieces. */
  largest?: number;
  /** Douglas-Peucker tolerance in board px. */
  simplify?: number;
  order?: "source" | "size" | "x" | "y";
  /** A base layer other drawings may cross. */
  backdrop?: boolean;
};

export type Placed = { polys: Pt[][]; pieces: number; dropped: number; biggest: number; box: Rect };

const sizeOf = (p: Pt[]) => {
  const b = boundsOf([p]);
  return Math.max(b.w, b.h);
};

/** Raw polylines onto the board: scaled or fitted, small pieces dropped, points thinned. */
export function place(raw: Pt[][], o: Placement): Placed {
  const bb = boundsOf(raw);
  let scale: number;
  let tx: number;
  let ty: number;
  if (o.w !== undefined || o.h !== undefined) {
    scale = Math.min(o.w !== undefined ? o.w / Math.max(bb.w, 1e-9) : Infinity, o.h !== undefined ? o.h / Math.max(bb.h, 1e-9) : Infinity);
    tx = (o.x ?? 0) - (bb.x + bb.w / 2) * scale;
    ty = (o.y ?? 0) - (bb.y + bb.h / 2) * scale;
  } else {
    scale = o.scale ?? 1;
    tx = o.x ?? 0;
    ty = o.y ?? 0;
  }
  let polys = raw.map((p) => p.map(([x, y]): Pt => [tx + x * scale, ty + y * scale]));
  const total = polys.length;
  const biggest = Math.max(0, ...polys.map(sizeOf));
  // Specks under 2 px are never worth a stroke.
  const min = Math.max(2, o.minSize ?? 0);
  polys = polys.filter((p) => sizeOf(p) >= min);
  if (o.largest !== undefined && polys.length > o.largest) {
    const keep = new Set(
      polys
        .map((p, i) => [sizeOf(p), i] as const)
        .sort((a, b) => b[0] - a[0])
        .slice(0, o.largest)
        .map(([, i]) => i),
    );
    polys = polys.filter((_, i) => keep.has(i));
  }
  const tol = o.simplify ?? 1;
  polys = polys.map((p) => simplify(p, tol)).filter((p) => p.length > 1);
  if (o.order === "size") polys.sort((a, b) => sizeOf(b) - sizeOf(a));
  else if (o.order === "x") polys.sort((a, b) => boundsOf([a]).x - boundsOf([b]).x);
  else if (o.order === "y") polys.sort((a, b) => boundsOf([a]).y - boundsOf([b]).y);
  return { polys, pieces: polys.length, dropped: total - polys.length, biggest, box: polys.length ? boundsOf(polys) : { x: o.x ?? 0, y: o.y ?? 0, w: 0, h: 0 } };
}
