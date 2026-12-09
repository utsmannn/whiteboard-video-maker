import { inflateSync } from "node:zlib";
import { clip, faceArea, faceStrokes } from "./face";
import { Bitmap, Pt, centerlines, outlines, simplify } from "./trace";

/** Grey levels from 0 (black) to 1, and the colour channels for finding edges between colours. */
export type Gray = { w: number; h: number; px: Float32Array; rgb: [Float32Array, Float32Array, Float32Array] };

/** Width and height from an image file's header: PNG, JPEG, GIF, WebP or SVG. */
export function imageSize(buf: Buffer): { w: number; h: number } | undefined {
  if (buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    for (let i = 2; i < buf.length - 9; ) {
      if (buf[i] !== 0xff) return undefined;
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return undefined;
  }
  if (buf.toString("ascii", 0, 3) === "GIF") return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const kind = buf.toString("ascii", 12, 16);
    if (kind === "VP8X") return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
    if (kind === "VP8L") {
      const b = buf.readUInt32LE(21);
      return { w: 1 + (b & 0x3fff), h: 1 + ((b >> 14) & 0x3fff) };
    }
    return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  }
  const text = buf.toString("utf8", 0, Math.min(buf.length, 4096));
  const svg = text.match(/<svg\b[^>]*>/i)?.[0];
  if (svg) {
    const vb = svg.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
    if (vb) return { w: Number(vb[1]), h: Number(vb[2]) };
    const w = svg.match(/\swidth\s*=\s*["']([\d.]+)/i), h = svg.match(/\sheight\s*=\s*["']([\d.]+)/i);
    if (w && h) return { w: Number(w[1]), h: Number(h[1]) };
  }
  return undefined;
}

/** An 8-bit, non-interlaced PNG (what Chrome writes) as grey levels from 0 (black) to 1. */
export function decodePng(buf: Buffer): Gray {
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  const depth = buf[24], type = buf[25];
  if (depth !== 8 || buf[28] !== 0) throw new Error("whiteboard: expected an 8-bit, non-interlaced PNG");
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[type as 0 | 2 | 4 | 6];
  if (!channels) throw new Error(`whiteboard: PNG colour type ${type} is not supported`);
  const idat: Buffer[] = [];
  for (let i = 8; i < buf.length; ) {
    const len = buf.readUInt32BE(i), kind = buf.toString("ascii", i + 4, i + 8);
    if (kind === "IDAT") idat.push(buf.subarray(i + 8, i + 8 + len));
    i += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const img = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? img[y * stride + x - channels] : 0;
      const b = y ? img[(y - 1) * stride + x] : 0;
      const c = x >= channels && y ? img[(y - 1) * stride + x - channels] : 0;
      const v = raw[src + x];
      let p = v;
      if (f === 1) p = v + a;
      else if (f === 2) p = v + b;
      else if (f === 3) p = v + ((a + b) >> 1);
      else if (f === 4) {
        const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
        p = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      img[y * stride + x] = p & 255;
    }
  }
  const px = new Float32Array(w * h);
  const rgb: Gray["rgb"] = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  for (let i = 0; i < w * h; i++) {
    const o = i * channels;
    // Transparent pixels count as the white board.
    const alpha = channels === 4 ? img[o + 3] / 255 : channels === 2 ? img[o + 1] / 255 : 1;
    for (let c = 0; c < 3; c++) rgb[c][i] = ((channels >= 3 ? img[o + c] : img[o]) / 255) * alpha + (1 - alpha);
    px[i] = 0.299 * rgb[0][i] + 0.587 * rgb[1][i] + 0.114 * rgb[2][i];
  }
  return { w, h, px, rgb };
}

function blur(g: { w: number; h: number; px: Float32Array }, sigma: number): Float32Array {
  const r = Math.ceil(sigma * 3);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  const { w, h } = g;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = -r; i <= r; i++) v += k[i + r] * g.px[y * w + Math.min(w - 1, Math.max(0, x + i))];
      tmp[y * w + x] = v / sum;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = -r; i <= r; i++) v += k[i + r] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
      out[y * w + x] = v / sum;
    }
  return out;
}

/** Otsu's threshold: the grey level that best splits ink from paper. */
export function otsu(g: Gray): number {
  const hist = new Array(256).fill(0);
  for (const v of g.px) hist[Math.min(255, Math.round(v * 255))]++;
  const n = g.px.length;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let wb = 0, sumB = 0, best = 0, at = 128;
  for (let t = 0; t < 256; t++) {
    wb += hist[t];
    if (!wb || wb === n) continue;
    sumB += t * hist[t];
    const mb = sumB / wb, mf = (sumAll - sumB) / (n - wb);
    const between = wb * (n - wb) * (mb - mf) ** 2;
    if (between > best) (best = between), (at = t);
  }
  return (at + 0.5) / 255;
}

export function threshold(g: Gray, t: number): Bitmap {
  const on = new Uint8Array(g.w * g.h);
  for (let i = 0; i < on.length; i++) on[i] = g.px[i] < t ? 1 : 0;
  return { w: g.w, h: g.h, on };
}

/** Canny edges: one pixel wide, kept where the gradient is among the strongest `keep` share. */
export function edges(g: Gray, sigma: number, keep: number): Bitmap {
  const { w, h } = g;
  const mag = new Float32Array(w * h), ang = new Uint8Array(w * h);
  // The strongest channel's gradient: yellow on white is faint in grey but plain in blue.
  for (const ch of g.rgb) {
    const s = blur({ w, h, px: ch }, sigma);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const gx = s[i - w + 1] + 2 * s[i + 1] + s[i + w + 1] - s[i - w - 1] - 2 * s[i - 1] - s[i + w - 1];
        const gy = s[i + w - 1] + 2 * s[i + w] + s[i + w + 1] - s[i - w - 1] - 2 * s[i - w] - s[i - w + 1];
        const m = Math.hypot(gx, gy);
        if (m <= mag[i]) continue;
        mag[i] = m;
        const a = ((Math.atan2(gy, gx) * 180) / Math.PI + 180) % 180;
        ang[i] = a < 22.5 || a >= 157.5 ? 0 : a < 67.5 ? 1 : a < 112.5 ? 2 : 3;
      }
  }
  const nms = new Float32Array(w * h);
  const step = [[1, 0], [1, 1], [0, 1], [-1, 1]];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const [dx, dy] = step[ang[i]];
      if (mag[i] >= mag[i + dy * w + dx] && mag[i] >= mag[i - dy * w - dx]) nms[i] = mag[i];
    }
  const vals = Array.from(nms).filter((v) => v > 0).sort((a, b) => b - a);
  // A clean drawing has only strong edges, so the share alone would drop some of them.
  const high = Math.min(vals[Math.min(vals.length - 1, Math.floor(vals.length * keep))] ?? Infinity, (vals[0] ?? 0) * 0.35);
  const low = high * 0.45;
  // The picture's own border is not an edge of what it shows.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < 3 || y < 3 || x >= w - 3 || y >= h - 3) nms[y * w + x] = 0;
  const on = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let i = 0; i < on.length; i++) if (nms[i] >= high) (on[i] = 1), stack.push(i);
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (!on[j] && nms[j] >= low) (on[j] = 1), stack.push(j);
      }
  }
  return { w, h, on };
}

export type Mode = "lines" | "edges" | "fill" | "face";
export const DETAIL = {
  low: { size: 320, sigma: 2.4, keep: 0.12, max: 60, min: 0.05, tol: 1.2 },
  medium: { size: 480, sigma: 2, keep: 0.16, max: 140, min: 0.03, tol: 0.9 },
  high: { size: 720, sigma: 1.6, keep: 0.2, max: 280, min: 0.018, tol: 0.7 },
};
export type Detail = keyof typeof DETAIL;

/** Picks a mode: two-tone pictures are line art or filled shapes, anything with shading is traced by its edges. */
export function guessMode(g: Gray): Mode {
  const t = otsu(g);
  // Two-tone means near-white paper and dark ink; colour or shading means a picture.
  let mid = 0;
  for (let i = 0; i < g.px.length; i++) {
    const [r, gg, b] = [g.rgb[0][i], g.rgb[1][i], g.rgb[2][i]];
    const sat = Math.max(r, gg, b) - Math.min(r, gg, b);
    if (sat > 0.2 || (g.px[i] > 0.3 && g.px[i] < 0.85)) mid++;
  }
  if (mid / g.px.length > 0.1) return "edges";
  const ink = threshold(g, t);
  const area = ink.on.reduce((s, v) => s + v, 0);
  if (!area) return "edges";
  // Line art: ink much thinner than the picture; filled shapes: thick ink.
  const skeleton = centerlines(ink, { simplify: 0 }).reduce((s, p) => s + p.length, 0) || 1;
  return area / skeleton < Math.max(g.w, g.h) * 0.02 ? "lines" : "fill";
}

const length = (p: Pt[]) => p.reduce((s, q, i) => (i ? s + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);

/** The picture as RGB bytes, the input face detection takes. */
export function rgbBytes(g: Gray): Uint8Array {
  const out = new Uint8Array(g.w * g.h * 3);
  for (let i = 0; i < g.w * g.h; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(g.rgb[c][i] * 255);
  return out;
}

/**
 * Strokes for a sketch of the picture, longest first, at most `max` of them. In face mode the
 * edges stop at each face (68 landmarks), which is drawn last from its landmarks instead.
 */
export function sketch(g: Gray, mode: Mode, detail: Detail, max?: number, faces: Pt[][] = []): Pt[][] {
  const d = DETAIL[detail];
  const side = Math.max(g.w, g.h);
  const minLength = side * d.min;
  const tidy = (strokes: Pt[][]) =>
    strokes
      .map((p) => simplify(p, d.tol))
      .sort((a, b) => length(b) - length(a))
      .slice(0, max ?? d.max);
  if (mode === "fill") return tidy(outlines(threshold(g, otsu(g)), { minLength, simplify: d.tol }));
  if (mode === "lines") return tidy(centerlines(threshold(g, otsu(g)), { minLength, simplify: d.tol }));
  const e = edges(g, d.sigma * (side / d.size), d.keep);
  if (mode === "edges" || !faces.length) return tidy(centerlines(e, { minLength, simplify: d.tol, dots: false }));
  // Clipping needs the dense centre line: a simplified segment can jump across a face.
  const around = clip(centerlines(e, { minLength, simplify: 0, dots: false }), faces.map(faceArea), minLength);
  const r = Math.max(2, Math.round(side * 0.008));
  const seen = ([x, y]: Pt) => {
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const X = Math.round(x) + dx, Y = Math.round(y) + dy;
        if (X >= 0 && Y >= 0 && X < e.w && Y < e.h && e.on[Y * e.w + X]) return true;
      }
    return false;
  };
  return [...tidy(around), ...faces.flatMap((f) => faceStrokes(f, seen).map((p) => simplify(p, 0.3)))];
}
