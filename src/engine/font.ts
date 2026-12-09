import { FONT_DATA } from "../fonts";
import ARABIC_DATA from "../fonts/Arabic.json";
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

type Form = { adv: number; d: string };
type ArabicData = { alefHeight: number; space: number; glyphs: Record<string, Partial<Record<"isol" | "init" | "medi" | "fina", Form>>> };
const AR = ARABIC_DATA as ArabicData;
/** Letters, as opposed to digits and signs: a word with one is written right to left. */
const ARABIC_LETTER = /[\u0620-\u064A\u066E-\u06D3\u06FA-\u06FF\u0750-\u077F]/;
/** Vowel marks and other Arabic diacritics: left out of the handwriting. */
export const ARABIC_MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/;
const LAM_ALEF = "اأإآ";

/** Whether layoutText can write this character in the given font, Arabic included. */
export function canWrite(font: string, ch: string): boolean {
  return ch in (FONTS[font]?.glyphs ?? {}) || ch in AR.glyphs || ARABIC_MARKS.test(ch);
}

/** Arabic letters in their joining forms, lam-alef as one ligature; joinsNext ends a pen-down run when false. */
function shapeArabic(word: string): { ch: string; form?: Form; joinsNext: boolean }[] {
  const chars = [...word].filter((c) => !ARABIC_MARKS.test(c));
  const units: string[] = [];
  for (let i = 0; i < chars.length; i++)
    if (chars[i] === "ل" && chars[i + 1] && LAM_ALEF.includes(chars[i + 1])) units.push("ل" + chars[++i]);
    else units.push(chars[i]);
  const joinsAfter = (u?: string) => !!(u && AR.glyphs[u]?.init);
  const joinsBefore = (u?: string) => !!(u && AR.glyphs[u]?.fina);
  return units.map((u, i) => {
    const g = AR.glyphs[u];
    if (!g) return { ch: u, joinsNext: false };
    const prev = joinsAfter(units[i - 1]) && joinsBefore(u);
    const next = joinsAfter(u) && joinsBefore(units[i + 1]);
    return { ch: u, form: (prev && next ? g.medi : prev ? g.fina : next ? g.init : g.isol) ?? g.isol, joinsNext: next };
  });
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
 * Lays text out as marker strokes; y is the block's vertical middle, `align` picks the side x is on.
 * Each letter gets its own small rotation, scale and baseline shift so repeats never look stamped.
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

  // A run of glyphs that is jittered as one: a Latin letter, or Arabic letters joined by the pen.
  type Run = { strokes: Pt[][]; dots: Pt[][]; w: number; scale: number };  // w in px
  const latinRun = (ch: string): Run => {
    const g = font.glyphs[ch] ?? font.glyphs["?"];
    return { strokes: g.d ? glyphStrokes(fontName, g.d) : [], dots: [], w: g.adv * s, scale: s };
  };
  const sa = o.size / AR.alefHeight;
  const dotSize = AR.alefHeight * 0.18;
  // Arabic strokes in visual order: right to left within a run, body first, then dots and hamzas.
  const arabicRuns = (word: string): Run[] => {
    const runs: Run[] = [];
    let cur: Run | null = null;
    let x = 0;
    for (const u of shapeArabic(word)) {
      if (!u.form) {
        if (cur) runs.push(done(cur)), (cur = null), (x = 0);
        runs.push(latinRun(u.ch));
        continue;
      }
      cur ??= { strokes: [], dots: [], w: 0, scale: sa };  // w in font units until the run ends
      x += u.form.adv;
      for (const st of u.form.d ? glyphStrokes("Arabic", u.form.d) : []) {
        const xs = st.map((p) => p[0]), ys = st.map((p) => p[1]);
        const wide = Math.max(...xs) - Math.min(...xs), tall = Math.max(...ys) - Math.min(...ys);
        // Written from its right end, or from the top when it stands upright.
        const a = st[0], z = st[st.length - 1];
        const flip = wide >= tall * 0.6 ? z[0] > a[0] : z[1] < a[1];
        const pts = (flip ? [...st].reverse() : st).map(([gx, gy]): Pt => [cur!.w + u.form!.adv - gx, gy]);
        (Math.max(wide, tall) < dotSize ? cur.dots : cur.strokes).push(pts);
      }
      cur.w = x;
      if (!u.joinsNext) runs.push(done(cur)), (cur = null), (x = 0);
    }
    if (cur) runs.push(done(cur));
    return runs;
  };
  // Points were laid out as distance from the run's right edge; turn them into x and px width.
  const done = (r: Run): Run => {
    const flip = (st: Pt[]) => st.map(([x, y]): Pt => [r.w - x, y]);
    return { ...r, strokes: r.strokes.map(flip), dots: r.dots.map(flip), w: r.w * sa };
  };

  // Arabic digits and signs stand alone; everything else comes from the Latin font.
  const charRun = (ch: string): Run => (AR.glyphs[ch]?.isol ? arabicRuns(ch)[0] : latinRun(ch));

  lines.forEach((line, li) => {
    const rtl = ARABIC_LETTER.test(line);
    // A right-to-left line keeps each stretch of Latin words and numbers left to right, in place.
    const words: string[] = [];
    for (const w of rtl ? line.split(" ") : [line]) {
      const last = words.length - 1;
      if (last >= 0 && !ARABIC_LETTER.test(w) && !ARABIC_LETTER.test(words[last])) words[last] += " " + w;
      else words.push(w);
    }
    const space = font.glyphs[" "]?.adv ? font.glyphs[" "].adv * s : AR.space * sa;
    const wordRuns = words.map((w) => (ARABIC_LETTER.test(w) ? arabicRuns(w) : [...w].map(charRun)));
    const runWidth = (rs: Run[]) => rs.reduce((t, r) => t + r.w, 0);
    const width = wordRuns.reduce((t, rs) => t + runWidth(rs), 0) + (words.length - 1) * (rtl ? space : 0);
    const left = o.align === "left" ? o.x : o.align === "right" ? o.x - width : o.x - width / 2;
    const baseline = o.y - blockH / 2 + o.size + li * lineGap;
    const slope = (r() - 0.5) * 0.02 * mess;

    let gi = 0;
    const place = (run: Run, x: number) => {
      const w = run.w;
      const rot = (r() - 0.5) * 0.06 * mess;
      const sc = run.scale * (1 + (r() - 0.5) * 0.07 * mess);
      const dy = (r() - 0.5) * 0.06 * o.size * mess + (x - left) * slope;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const ox = w / 2;
      for (const st of [...run.strokes, ...run.dots]) {
        const pts = st.map(([gx, gy]): Pt => {
          const px = gx * sc - ox;
          const py = gy * sc;
          return [x + ox + px * cos - py * sin, baseline + dy + px * sin + py * cos];
        });
        strokes.push(chaikin(pts, 2));
        letters.push(li * 1000 + gi);
      }
      gi++;
      return w;
    };

    if (!rtl) {
      let x = left;
      for (const run of wordRuns[0]) x += place(run, x);
    } else {
      // Words from the right edge leftwards; inside an Arabic word runs also go leftwards.
      let right = left + width;
      wordRuns.forEach((rs, wi) => {
        const ww = runWidth(rs);
        if (ARABIC_LETTER.test(words[wi])) {
          let x = right;
          for (const run of rs) (x -= run.w), place(run, x);
        } else {
          let x = right - ww;
          for (const run of rs) x += place(run, x);
        }
        right -= ww + (wi < words.length - 1 ? space : 0);
      });
    }
    lineBoxes.push({ x: left, y: baseline - o.size, w: width, h: o.size * 1.08 });
  });

  return { strokes, letters, bounds: boundsOf(strokes), box: union(...lineBoxes) };
}
