// `whiteboard spec`: the scene format, printed from the same tables the gate uses.
import { FONTS } from "../engine/font";
import { ACTIONS, ACTION_ALIASES, CODES, COLORS, Field, NARRATION, STYLE, TOP, VIDEO } from "../engine/spec";
import { DEFAULT_STYLE } from "../engine/timeline";

function typeOf(f: Field): string {
  switch (f.t) {
    case "number":
      return `number ${f.min}..${f.max}${f.int ? ", whole" : ""}${f.even ? ", even" : ""}`;
    case "string":
      return `text, ${f.min}-${f.max} chars`;
    case "boolean":
      return "true | false";
    case "enum":
      return f.values.map((v) => `"${v}"`).join(" | ");
    case "point":
      return "[x, y]";
    case "ref":
      return "id";
    case "target":
      return "id | [x, y]";
    case "color":
      return `${COLORS.join(" | ")} | "#rrggbb"`;
    case "font":
      return "font name";
    case "focus":
      return '"all" | [ids] | {x, y, w, h}';
    case "id":
      return "id";
    case "time":
      return f.cues ? "time | cue:N" : "time";
    case "svgpath":
      return "SVG path data";
    case "cues":
      return "[{start, end, text}]";
    case "file":
      return `${f.kind} file path`;
    case "dir":
      return "folder path";
    case "shape":
      return "shape name";
    case "durations":
      return "[seconds, ...]";
  }
}

function fieldLines(fields: Record<string, Field>, indent: string): string[] {
  const w = Math.max(...Object.keys(fields).map((k) => k.length)) + 2;
  return Object.entries(fields).map(([k, f]) => {
    const name = (k + (f.required ? "*" : "")).padEnd(w);
    const def = f.default !== undefined ? ` Default ${JSON.stringify(f.default)}.` : "";
    return `${indent}${name}${typeOf(f)}\n${indent}${" ".repeat(w)}${f.doc}${def}`;
  });
}

export function specText(only?: string): string {
  if (only) {
    const a = ACTIONS[only];
    if (!a) return "";
    return [`${only}: ${a.doc}`, ...fieldLines(a.fields, "  "), a.oneOf ? `  Give exactly one of: ${a.oneOf.map((g) => g.join(" + ")).join(" | ")}.` : "", a.anyOf ? `  Give at least one of: ${a.anyOf.join(", ")}.` : ""]
      .filter(Boolean)
      .join("\n");
  }
  const out: string[] = [];
  out.push(
    "WHITEBOARD SCENE FORMAT",
    "",
    "A scene is a JSON file: one board, drawn in order by a hand with a marker, filmed by a camera",
    "that moves by itself to keep the new work in view. Board coordinates are pixels, y grows downward,",
    "and the board reaches ±8000 each way. The first shot frames the first drawing; at the default zoom",
    "a 1920x1080 frame shows about 1420 x 800 board px. Fields marked * are required.",
    "",
    "TOP LEVEL",
    ...Object.entries(TOP).map(([k, d]) => `  ${k.padEnd(11)}${d}`),
    "",
    "VIDEO  (\"video\": {...})",
    ...fieldLines(VIDEO, "  "),
    "",
    "STYLE  (\"style\": {...})",
    ...fieldLines(STYLE, "  "),
    "",
    "NARRATION  (\"narration\": {...})",
    ...fieldLines(NARRATION, "  "),
    "",
    "ACTIONS  (\"actions\": [{\"type\": ..., ...}, ...])",
  );
  for (const [name, a] of Object.entries(ACTIONS)) {
    out.push("", `${name}: ${a.doc}`, ...fieldLines(a.fields, "  "));
    if (a.oneOf) out.push(`  Give exactly one of: ${a.oneOf.map((g) => g.join(" + ")).join(" | ")}.`);
    if (a.anyOf) out.push(`  Give at least one of: ${a.anyOf.join(", ")}.`);
  }
  out.push(
    "",
    "TIMES",
    '  Any time field takes seconds (90) or a string: "90s", "2m", "1m30s", "1:30", "01:02:03.5".',
    '  at may also name a narration cue: "cue:3", "cue:3+0.5", "cue:3-0.2" (needs narration.subtitles).',
    "",
    "NARRATION, STEP BY STEP",
    "  1. Put a say line on the actions it talks about. An action with say starts when its line starts;",
    "     the next say line waits for this one to end. Until there is a voice, whiteboard estimates how",
    "     long each line takes (narration.wpm).",
    "  2. `whiteboard narration scene.json --format json` lists the lines (n, text, estimated times);",
    "     --format txt prints the bare script, --format srt|vtt timed subtitles.",
    "  3. Voice-over, the easy way: make one audio clip per line with any text-to-speech, save them as",
    '     voice/1.wav, voice/2.wav ... next to the scene and set narration.clips: "voice". Each line lasts',
    "     as long as its clip, the drawing waits for it, and the render mixes the clips in. No drift.",
    "     Or, with one voice-over file: set narration.audio and narration.subtitles (its SRT/VTT). Say lines",
    "     are matched to the cues in order; `whiteboard check` refuses a voice that runs ahead of the drawing.",
    "  4. narration.captions: true shows the narration as subtitles; false (the default) leaves it unseen.",
    "     --captions/--no-captions overrides it for one command.",
    "",
    "LAYOUT RULES THE GATE ENFORCES",
    "  - Strokes of different drawings may not touch, except marks attached to their target",
    "    (arrow ends, underline, circle, check, annotate).",
    "  - Text inside a rect or ellipse keeps clear of the outline.",
    "  - Text is at least 2% of the frame height on screen when it is written.",
    "  - Every id is drawn before anything refers to it.",
    "",
    `COLOURS  ${COLORS.join(", ")} or #rrggbb`,
    `FONTS    ${Object.keys(FONTS).join(", ")} (default ${DEFAULT_STYLE.font}; see \`whiteboard fonts\`)`,
    "",
    "COMMON MIX-UPS",
    "  " +
      Object.entries(ACTION_ALIASES)
        .map(([k, v]) => `${k} -> ${v.split(" ")[0]}`)
        .join(", "),
    "",
    "GATE CODES (warnings block only with --strict)",
    ...Object.entries(CODES).map(([k, c]) => `  ${k.padEnd(28)}${c.severity.padEnd(8)} ${c.doc}`),
  );
  return out.join("\n");
}

export function specJson() {
  return { top: TOP, video: VIDEO, style: STYLE, narration: NARRATION, actions: ACTIONS, aliases: ACTION_ALIASES, colors: COLORS, fonts: Object.keys(FONTS), codes: CODES };
}
