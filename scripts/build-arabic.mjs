// Makes a single-line Arabic font for the handwriting: every letter in each of its joining forms
// is shaped with HarfBuzz, filled into a bitmap and thinned to its centre line.
// Usage: node scripts/build-arabic.mjs <font.ttf> [out.json]
import { readFileSync, writeFileSync } from "node:fs";
import * as hb from "harfbuzzjs";
import { centerlines } from "../src/trace/trace.ts";

const [src, out = "src/fonts/Arabic.json"] = process.argv.slice(2);
if (!src) {
  console.error("usage: node scripts/build-arabic.mjs <font.ttf> [out.json]");
  process.exit(2);
}

// Joining type per letter (Unicode ArabicShaping.txt): D joins both sides, R only the letter before it, U neither.
const D = "ئبتثجحخسشصضطظعغفقكلمنهيىپچڤکگیٹںھہـ";
const R = "آأؤإاةدذرزوژڈڑےۀ";
const U = "ء٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹،؛؟٪";
const LIGATURES = ["لا", "لأ", "لإ", "لآ"];
const ZWJ = "‍";
const PX = 600; // bitmap pixels per em

const face = new hb.Face(new hb.Blob(readFileSync(src).buffer));
const font = new hb.Font(face);
const upem = face.upem;
const scale = PX / upem;

function shape(text) {
  const buf = new hb.Buffer();
  buf.addText(text);
  buf.guessSegmentProperties();
  hb.shape(font, buf);
  const glyphs = buf.getGlyphInfosAndPositions();
  // Glyph positions run left to right; leave out the joiners.
  let x = 0;
  const parts = [];
  for (const g of glyphs) {
    if (text[g.cluster] !== ZWJ) parts.push({ d: font.glyphToPath(g.codepoint), x: x + g.xOffset, y: g.yOffset, adv: g.xAdvance });
    x += g.xAdvance;
  }
  const left = Math.min(...parts.map((p) => p.x));
  return { parts, adv: parts.reduce((s, p) => s + p.adv, 0), left };
}

// Font outlines (y up) to polygons in font units.
function polygons(parts) {
  const polys = [];
  for (const p of parts) {
    const tok = p.d.match(/[MLQCZ]|-?[\d.]+(?:e-?\d+)?/g) ?? [];
    let cur = [0, 0], poly = null;
    for (let i = 0; i < tok.length; ) {
      const c = tok[i++];
      const num = () => Number(tok[i++]);
      const at = () => [num() + p.x, num() + p.y];
      if (c === "M") (poly = [(cur = at())]), polys.push(poly);
      else if (c === "L") poly.push((cur = at()));
      else if (c === "Q") {
        const q = at(), e = at();
        for (let k = 1; k <= 8; k++) {
          const t = k / 8, u = 1 - t;
          poly.push([u * u * cur[0] + 2 * u * t * q[0] + t * t * e[0], u * u * cur[1] + 2 * u * t * q[1] + t * t * e[1]]);
        }
        cur = e;
      } else if (c === "C") {
        const a = at(), b = at(), e = at();
        for (let k = 1; k <= 10; k++) {
          const t = k / 10, u = 1 - t;
          poly.push([u ** 3 * cur[0] + 3 * u * u * t * a[0] + 3 * u * t * t * b[0] + t ** 3 * e[0], u ** 3 * cur[1] + 3 * u * u * t * a[1] + 3 * u * t * t * b[1] + t ** 3 * e[1]]);
        }
        cur = e;
      }
    }
  }
  return polys;
}

// Non-zero winding scanline fill.
function rasterize(polys, x0, y1, w, h) {
  const on = new Uint8Array(w * h);
  const edges = [];
  for (const poly of polys)
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const ax = (a[0] - x0) * scale, ay = (y1 - a[1]) * scale, bx = (b[0] - x0) * scale, by = (y1 - b[1]) * scale;
      if (ay !== by) edges.push([ax, ay, bx, by]);
    }
  for (let y = 0; y < h; y++) {
    const sy = y + 0.5;
    const hits = [];
    for (const [ax, ay, bx, by] of edges) {
      if ((sy < ay) === (sy < by)) continue;
      hits.push([ax + ((sy - ay) / (by - ay)) * (bx - ax), by > ay ? 1 : -1]);
    }
    hits.sort((p, q) => p[0] - q[0]);
    let wind = 0;
    for (let i = 0; i < hits.length - 1; i++) {
      wind += hits[i][1];
      if (!wind) continue;
      for (let x = Math.max(0, Math.ceil(hits[i][0] - 0.5)); x < Math.min(w, hits[i + 1][0] - 0.5); x++) on[y * w + x] = 1;
    }
  }
  return on;
}

const r1 = (v) => Math.round(v * 10) / 10;

/** One letter form as strokes in font units, y down, baseline at 0, x from 0 to adv. */
function glyph(text, joinsLeft, joinsRight) {
  const { parts, adv, left } = shape(text);
  const polys = polygons(parts);
  const pts = polys.flat();
  if (!pts.length) return { adv, d: "" };
  const pad = 8 / scale;
  const x0 = Math.min(...pts.map((p) => p[0])) - pad, x1 = Math.max(...pts.map((p) => p[0])) + pad;
  const y0 = Math.min(...pts.map((p) => p[1])) - pad, y1 = Math.max(...pts.map((p) => p[1])) + pad;
  const w = Math.ceil((x1 - x0) * scale), h = Math.ceil((y1 - y0) * scale);
  const on = rasterize(polys, x0, y1, w, h);
  const strokes = centerlines({ w, h, on }, { simplify: 0.6 }).map((s) => s.map(([px, py]) => [px / scale + x0 - left, py / scale - y1]));
  // Thinning stops half a stroke short of the joins; reach the edge so letters connect.
  const reach = 40 * (upem / 1000);
  for (const s of strokes)
    for (const end of [s[0], s[s.length - 1]]) {
      if (Math.abs(end[1]) > reach * 2) continue;
      if (joinsLeft && end[0] < reach) end[0] = 0;
      if (joinsRight && end[0] > adv - reach) end[0] = adv;
    }
  return { adv: r1(adv), d: strokes.map((s) => "M " + s.map((p) => `${Math.round(p[0])} ${Math.round(p[1])}`).join(" L ")).join(" ") };
}

const glyphs = {};
for (const ch of D) glyphs[ch] = { isol: glyph(ch, false, false), init: glyph(ch + ZWJ, true, false), medi: glyph(ZWJ + ch + ZWJ, true, true), fina: glyph(ZWJ + ch, false, true) };
for (const ch of R) glyphs[ch] = { isol: glyph(ch, false, false), fina: glyph(ZWJ + ch, false, true) };
for (const ch of U) glyphs[ch] = { isol: glyph(ch, false, false) };
for (const lig of LIGATURES) glyphs[lig] = { isol: glyph(lig, false, false), fina: glyph(ZWJ + lig, false, true) };

// The renderer sizes Arabic by the height of alef, as it sizes Latin by cap height.
const alef = glyphs["ا"].isol.d.match(/-?[\d.]+/g).map(Number).filter((_, i) => i % 2 === 1);
const alefHeight = r1(-Math.min(...alef));
const name = "ArabicLine";
writeFileSync(out, JSON.stringify({ name, unitsPerEm: upem, alefHeight, space: r1(shape(" ").adv), glyphs }));
console.log(`${out}: ${name}, ${Object.keys(glyphs).length} letters and ligatures, alef ${alefHeight} of ${upem} units`);
