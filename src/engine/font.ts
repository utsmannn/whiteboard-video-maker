import { FONT_DATA } from "../fonts";
import { Pt, Rect, boundsOf, chaikin, union } from "./geometry";
import { rng } from "./random";

type FontData = { capHeight: number; glyphs: Record<string, { adv: number; d: string }> };

export const FONTS = FONT_DATA as Record<string, FontData>;
export type FontName = keyof typeof FONT_DATA;
export const DEFAULT_FONT: FontName = "EMSTech";

const parsed = new Map<string, Pt[][]>();

/** A glyph's strokes in font units (y down, baseline at 0), in the order a hand writes them. */
function glyphStrokes(font: string, d: string): Pt[][] {
  const key = font + d;
  const hit = parsed.get(key);
  if (hit) return hit;
  const tok = d.trim().split(/\s+/);
  const strokes: Pt[][] = [];
  for (let i = 0; i < tok.length; ) {
    const cmd = tok[i++];
    const p: Pt = [Number(tok[i++]), Number(tok[i++])];
    if (cmd === "M") strokes.push([p]);
    else strokes[strokes.length - 1].push(p);
  }
  const out = strokes.filter((s) => s.length > 1);
  parsed.set(key, out);
  return out;
}

/** Real cap height, measured from "H": the font files' own metadata is not reliable. */
const capCache = new Map<string, number>();
function capHeight(name: string): number {
  let c = capCache.get(name);
  if (c === undefined) {
    const f = FONTS[name];
    const h = f.glyphs["H"];
    c = h?.d ? -Math.min(...glyphStrokes(name, h.d).flat().map((p) => p[1])) : f.capHeight;
    capCache.set(name, c);
  }
  return c;
}

export type TextOptions = {
  x: number;
  y: number;
  /** Cap height in world px. */
  size: number;
  align?: "left" | "center" | "right";
  font?: string;
  seed: number;
  /** 0 = typeset, 1 = loose handwriting. */
  messiness?: number;
};

/** `bounds` covers all ink; `box` spans cap height to baseline, which is what a hand underlines or circles. */
export type TextLayout = { strokes: Pt[][]; letters: number[]; bounds: Rect; box: Rect };

/**
 * Lays text out as marker strokes. (x, y) is the anchor of the block's vertical
 * middle; `align` picks which side x sits on. Each letter gets its own small
 * rotation, scale and baseline shift so repeated letters never look stamped.
 */
export function layoutText(text: string, o: TextOptions): TextLayout {
  const fontName = o.font ?? DEFAULT_FONT;
  const font = FONTS[fontName];
  if (!font) throw new Error(`whiteboard: unknown font "${fontName}". Available: ${Object.keys(FONTS).join(", ")}`);
  const s = o.size / capHeight(fontName);
  const mess = o.messiness ?? 1;
  const r = rng(o.seed);
  const lines = text.split("\n");
  const lineGap = o.size * 2.0;
  const blockH = o.size + (lines.length - 1) * lineGap;
  const strokes: Pt[][] = [];
  const letters: number[] = [];
  const lineBoxes: Rect[] = [];

  lines.forEach((line, li) => {
    const glyphs = [...line].map((ch) => font.glyphs[ch] ?? font.glyphs["?"]);
    const width = glyphs.reduce((w, g) => w + g.adv * s, 0);
    let x = o.align === "left" ? o.x : o.align === "right" ? o.x - width : o.x - width / 2;
    const baseline = o.y - blockH / 2 + o.size + li * lineGap;
    const slope = (r() - 0.5) * 0.02 * mess;
    const startX = x;

    glyphs.forEach((g, gi) => {
      if (g.d) {
        const rot = (r() - 0.5) * 0.06 * mess;
        const sc = s * (1 + (r() - 0.5) * 0.07 * mess);
        const dy = (r() - 0.5) * 0.06 * o.size * mess + (x - startX) * slope;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        const ox = (g.adv * s) / 2;
        for (const st of glyphStrokes(fontName, g.d)) {
          const pts = st.map(([gx, gy]): Pt => {
            const px = gx * sc - ox;
            const py = gy * sc;
            return [x + ox + px * cos - py * sin, baseline + dy + px * sin + py * cos];
          });
          strokes.push(chaikin(pts, 2));
          letters.push(li * 1000 + gi);
        }
      }
      x += g.adv * s;
    });
    lineBoxes.push({ x: startX, y: baseline - o.size, w: x - startX, h: o.size * 1.08 });
  });

  return { strokes, letters, bounds: boundsOf(strokes), box: union(...lineBoxes) };
}
