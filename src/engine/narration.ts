// Matching say lines to the cues of a real voice-over. Text-to-speech tools often split
// a long line into several cues, so one say line may own a run of cues.
import { AUDIO_EXTS } from "./spec";
import type { Cue } from "./time";

/** Clip files in a folder, by say-line number (1-based): the last number in the name. */
export function numberClips(names: string[]): { byLine: Map<number, string>; duplicates: [number, string, string][] } {
  const byLine = new Map<number, string>();
  const duplicates: [number, string, string][] = [];
  for (const name of [...names].sort()) {
    const ext = (/\.[^.]+$/.exec(name)?.[0] ?? "").toLowerCase();
    if (!AUDIO_EXTS.includes(ext)) continue;
    const m = /(\d+)\D*$/.exec(name.slice(0, -ext.length));
    if (!m) continue;
    const n = Number(m[1]);
    const prev = byLine.get(n);
    if (prev) duplicates.push([n, prev, name]);
    else byLine.set(n, name);
  }
  return { byLine, duplicates };
}

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/** 1 = same words, 0 = nothing in common (Dice coefficient over word multisets). */
export function similarity(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (wa.length === 0 && wb.length === 0) return 1;
  const count = new Map<string, number>();
  for (const w of wa) count.set(w, (count.get(w) ?? 0) + 1);
  let common = 0;
  for (const w of wb) {
    const n = count.get(w) ?? 0;
    if (n > 0) {
      common++;
      count.set(w, n - 1);
    }
  }
  return (2 * common) / (wa.length + wb.length);
}

export type Alignment =
  | { ok: true; groups: number[][]; scores: number[] }
  | { ok: false; message: string };

const MAX_RUN = 12;

/** Assign every cue, in order, to a say line; each line gets one or more consecutive cues. */
export function alignSays(says: string[], cues: Cue[]): Alignment {
  const S = says.length;
  const C = cues.length;
  if (C < S) return { ok: false, message: `${S} say lines but the subtitles have only ${C} cues` };
  if (C === S) return { ok: true, groups: says.map((_, i) => [i]), scores: says.map((s, i) => similarity(s, cues[i].text)) };
  if (C > S * MAX_RUN) return { ok: false, message: `${C} cues for ${S} say lines is more than ${MAX_RUN} cues per line` };

  // best[i][j]: lowest cost to give the first i lines the first j cues.
  const best = Array.from({ length: S + 1 }, () => new Float64Array(C + 1).fill(Infinity));
  const from = Array.from({ length: S + 1 }, () => new Int32Array(C + 1).fill(-1));
  best[0][0] = 0;
  for (let i = 1; i <= S; i++)
    for (let j = i; j <= C - (S - i); j++)
      for (let k = Math.max(i - 1, j - MAX_RUN); k < j; k++) {
        if (best[i - 1][k] === Infinity) continue;
        const text = cues
          .slice(k, j)
          .map((c) => c.text)
          .join(" ");
        const cost = best[i - 1][k] + (1 - similarity(says[i - 1], text));
        if (cost < best[i][j]) {
          best[i][j] = cost;
          from[i][j] = k;
        }
      }
  if (best[S][C] === Infinity) return { ok: false, message: "the cues cannot be split into runs, one per say line" };
  const groups: number[][] = [];
  const scores: number[] = [];
  for (let i = S, j = C; i > 0; i--) {
    const k = from[i][j];
    const run = Array.from({ length: j - k }, (_, n) => k + n);
    groups.unshift(run);
    scores.unshift(similarity(says[i - 1], run.map((n) => cues[n].text).join(" ")));
    j = k;
  }
  return { ok: true, groups, scores };
}

/**
 * A cue as it appears on screen: at most two lines of about `perLine` characters.
 * Longer cues are split into pages that share the cue's time by length.
 */
export function captionPages(c: Cue, perLine = 42): Cue[] {
  const ws = c.text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of ws) {
    if (cur && (cur + " " + w).length > perLine) {
      lines.push(cur);
      cur = w;
    } else cur = cur ? cur + " " + w : w;
  }
  if (cur) lines.push(cur);
  const pages: string[] = [];
  for (let i = 0; i < lines.length; i += 2) pages.push(lines.slice(i, i + 2).join("\n"));
  if (pages.length <= 1) return [{ ...c, text: lines.join("\n") }];
  const total = pages.reduce((n, p) => n + p.length, 0);
  let t = c.start;
  return pages.map((p) => {
    const d = ((c.end - c.start) * p.length) / total;
    const page = { start: t, end: t + d, text: p };
    t += d;
    return page;
  });
}
