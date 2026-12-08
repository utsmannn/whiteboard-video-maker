// Times in a scene can be written for people: 90, "90s", "2m", "1m30s", "1:30",
// "01:02:03.5". `at` may also point into the narration: "cue:3", "cue:3+0.5", "cue:3-0.2".

export type Cue = { start: number; end: number; text: string };

const CLOCK = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/;
const UNITS = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+)ms)?$/;
const CUE = /^cue:(\d+)(?:([+-])(\d+(?:\.\d+)?))?$/;

/** Seconds, or an error message. */
export function parseTime(v: unknown, cues?: Cue[]): number | string {
  if (typeof v === "number") return Number.isFinite(v) ? v : "not a finite number";
  if (typeof v !== "string") return "expected seconds (a number) or a time string";
  const s = v.trim().toLowerCase();
  if (s === "") return "empty time";
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const cue = CUE.exec(s);
  if (cue) {
    if (!cues) return `"${v}" refers to the narration, but this field cannot use cues`;
    const n = Number(cue[1]);
    if (n < 1 || n > cues.length) return cues.length ? `there is no cue ${n} (the narration has ${cues.length})` : "the scene has no narration cues";
    const off = cue[3] ? Number(cue[3]) * (cue[2] === "-" ? -1 : 1) : 0;
    return Math.max(0, cues[n - 1].start + off);
  }
  const clock = CLOCK.exec(s);
  if (clock) return Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  const u = UNITS.exec(s.replace(/\s+/g, ""));
  if (u && (u[1] || u[2] || u[3] || u[4]))
    return Number(u[1] ?? 0) * 3600 + Number(u[2] ?? 0) * 60 + Number(u[3] ?? 0) + Number(u[4] ?? 0) / 1000;
  return `cannot read "${v}" as a time; use seconds (90), "1m30s", "1:30" or "cue:3"`;
}

/** parseTime for code that already passed the gate. */
export function seconds(v: unknown, cues?: Cue[]): number {
  const r = parseTime(v, cues);
  if (typeof r === "string") throw new Error(r);
  return r;
}

export const formatTime = (t: number) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
};

/** SRT or WebVTT text to cues. Returns cues plus the problems found, with line numbers. */
export function parseSubtitles(text: string): { cues: Cue[]; problems: string[] } {
  const cues: Cue[] = [];
  const problems: string[] = [];
  const lines = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  const stamp = (x: string) => {
    const m = /^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})$/.exec(x.trim());
    return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0")) / 1000 : NaN;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.includes("-->")) continue;
    const [a, rest] = line.split("-->");
    const start = stamp(a);
    const end = stamp(rest.trim().split(/\s+/)[0]);
    if (Number.isNaN(start) || Number.isNaN(end)) {
      problems.push(`line ${i + 1}: cannot read the timestamps in "${line.trim()}"`);
      continue;
    }
    const body: string[] = [];
    while (i + 1 < lines.length && lines[i + 1].trim() !== "") body.push(lines[++i].trim());
    const textOut = body.join("\n").replace(/<[^>]+>/g, "").trim();
    if (end <= start) problems.push(`line ${i + 1}: cue ends (${end}) before it starts (${start})`);
    if (!textOut) problems.push(`line ${i + 1}: cue has no text`);
    cues.push({ start, end, text: textOut });
  }
  if (cues.length === 0 && problems.length === 0) problems.push("no cues found (expected SRT or WebVTT: \"00:00:01,000 --> 00:00:03,500\")");
  return { cues, problems };
}
