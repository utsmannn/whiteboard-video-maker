// The scene format, as data. The gate validates against it and `whiteboard spec`
// prints it, so the rules an agent reads are the rules it is held to.

export type FieldType =
  | { t: "number"; min: number; max: number; int?: boolean; even?: boolean }
  | { t: "string"; min: number; max: number }
  | { t: "boolean" }
  | { t: "enum"; values: string[] }
  | { t: "point" }
  | { t: "ref" }
  | { t: "target" }
  | { t: "color" }
  | { t: "font" }
  | { t: "focus" }
  | { t: "id" }
  /** Seconds or a time string; `cues` allows "cue:N". */
  | { t: "time"; max: number; cues?: boolean }
  | { t: "svgpath" }
  | { t: "cues" }
  | { t: "file"; kind: "subtitles" | "audio" | "shape" }
  | { t: "dir" }
  | { t: "shape" }
  | { t: "durations" };

export type Field = FieldType & { required?: boolean; doc: string; default?: unknown };

const COORD = 8000;
const num = (min: number, max: number, doc: string, extra: Partial<Field> = {}): Field =>
  ({ t: "number", min, max, doc, ...extra }) as Field;

import { COLORS, THEME_NAMES } from "./theme";

export { COLORS };
export const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
export const SIDES = ["auto", "top", "bottom", "left", "right", "top-left", "top-right", "bottom-left", "bottom-right"];
export const SUBTITLE_EXTS = [".srt", ".vtt"];
export const SHAPE_EXTS = [".svg", ".geojson", ".json"];
/** Strokes one path may draw, after minSize and largest. */
export const MAX_PIECES = 300;
export const AUDIO_EXTS = [".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus"];

/** Longest single stop, and longest video. */
export const MAX_STOP = 1800;
export const MAX_DURATION = 3600;
export const LONG_DURATION = 1200;

const TIME_DOC = 'seconds (90) or a time string: "90s", "2m", "1m30s", "1:30", "01:02:03.5"';

const COMMON: Record<string, Field> = {
  id: { t: "id", doc: "Name for this drawing, so later actions can target it. Letters, digits, - and _; starts with a letter." },
  color: { t: "color", doc: `Marker colour: ${COLORS.join(", ")} or #rrggbb. Names follow the theme (see style.theme). Default: the current pen (see pen).` },
  width: num(1, 30, "Marker width in board px. Text picks its own from its size. Default: the current pen, else 6."),
  at: {
    t: "time",
    max: MAX_DURATION,
    cues: true,
    doc: `Do not start before this time: ${TIME_DOC}, or "cue:3" / "cue:3+0.5" for the start of a narration cue. Never moves an action earlier.`,
  },
  say: {
    t: "string",
    min: 1,
    max: 400,
    doc: "A narration line spoken as this action starts. Exported by `whiteboard narration` for voice-over, shown as a subtitle when narration.captions is true. The next say line waits for this one to finish; until narration.clips or narration.subtitles give real timings, its length is estimated.",
  },
  gap: num(0, 10, "Seconds of stillness after this action.", { default: 0.35 }),
  speed: num(0.25, 10, "Hand speed multiplier for this action: 2 draws it in half the time, pen lifts included.", { default: 1 }),
  dur: num(0.2, 120, "Seconds the strokes take, from the first touch to the last lift. Overrides speed and handSpeed: use it to keep a big map or a hatching short."),
  camera: {
    t: "enum",
    values: ["auto", "hold", "follow"],
    doc: "What the camera does while this is drawn. auto: moves to it when it is off-screen, at the edge, or would show much bigger closer up. hold: keeps the current shot (pins on a wide map). follow: keeps the zoom and pans with the pen (a route between two places). Default: hold after a camera action with hold, else auto.",
  },
};
const pick = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, COMMON[k]]));
const DRAW = pick("id", "color", "width", "at", "say", "gap", "speed", "dur", "camera");

/** oneOf: exactly one of these field groups. anyOf: at least one of these fields. */
export type ActionSpec = { doc: string; fields: Record<string, Field>; oneOf?: string[][]; anyOf?: string[] };

export const ACTIONS: Record<string, ActionSpec> = {
  write: {
    doc: "Handwrite text. (x, y) is the middle of the text block; align picks which side x sits on. Use \\n for new lines.",
    fields: {
      text: { t: "string", min: 1, max: 240, required: true, doc: "The words. Keep lines short: a board is read at a glance." },
      x: num(-COORD, COORD, "Board x.", { required: true }),
      y: num(-COORD, COORD, "Board y of the block's vertical middle.", { required: true }),
      size: num(18, 400, "Cap height in board px. Titles ~120-160, labels ~40-60, notes ~30-40.", { required: true }),
      align: { t: "enum", values: ["left", "center", "right"], doc: "Horizontal anchor.", default: "center" },
      font: { t: "font", doc: "Overrides style.font for this text." },
      ...DRAW,
    },
  },
  rect: {
    doc: "A hand-drawn box, centred on (x, y).",
    fields: {
      x: num(-COORD, COORD, "Centre x.", { required: true }),
      y: num(-COORD, COORD, "Centre y.", { required: true }),
      w: num(20, 4000, "Width.", { required: true }),
      h: num(20, 4000, "Height.", { required: true }),
      ...DRAW,
    },
  },
  ellipse: {
    doc: "A hand-drawn ellipse, centred on (x, y).",
    fields: {
      x: num(-COORD, COORD, "Centre x.", { required: true }),
      y: num(-COORD, COORD, "Centre y.", { required: true }),
      rx: num(10, 2000, "Horizontal radius.", { required: true }),
      ry: num(10, 2000, "Vertical radius.", { required: true }),
      ...DRAW,
    },
  },
  line: {
    doc: "A straight-ish hand-drawn line.",
    fields: {
      from: { t: "point", required: true, doc: "[x, y]" },
      to: { t: "point", required: true, doc: "[x, y]" },
      ...DRAW,
    },
  },
  path: {
    doc: "Any shape: icons, maps, doodles. From SVG path data (d), an SVG or GeoJSON file, or a named entry of the scene's shapes. Each piece (each subpath, island or ring) is one stroke, drawn in order; fills are ignored. With w and/or h the drawing is fitted into that box, centred on (x, y); otherwise (x, y) is where the source's (0, 0) lands and scale multiplies it.",
    fields: {
      d: { t: "svgpath", doc: 'SVG path data, e.g. "M0 0 C 40 -60, 120 -60, 160 0".' },
      file: {
        t: "file",
        kind: "shape",
        doc: `An ${SHAPE_EXTS.join(" / ")} file, path relative to the scene. SVG: path, polygon, polyline, line, rect, circle and ellipse, transforms applied; text is left out. GeoJSON: Polygon, MultiPolygon, LineString and MultiLineString, projected flat (good for a country or a region). Needs w or h.`,
      },
      shape: { t: "shape", doc: "The name of an entry in the scene's top-level shapes." },
      x: num(-COORD, COORD, "Board x: the centre of the box with w/h, else where the source's x = 0 lands.", { default: 0 }),
      y: num(-COORD, COORD, "Board y: the centre of the box with w/h, else where the source's y = 0 lands.", { default: 0 }),
      w: num(10, 8000, "Fit the drawing to this width (keeps its proportions; with h too, it fits inside both)."),
      h: num(10, 8000, "Fit the drawing to this height."),
      scale: num(0.0001, 10000, "Multiplies the source's coordinates, when there is no w or h.", { default: 1 }),
      minSize: num(0, 4000, "Leave out pieces smaller than this many board px (their longest side): small islands, specks. Pieces under 2 px are always left out.", { default: 0 }),
      largest: num(1, MAX_PIECES, "Keep only this many pieces, the biggest ones. The quickest way to make a map less detailed.", { int: true }),
      simplify: num(0, 50, "Smooth out wiggles smaller than this many board px. 3-6 makes a detailed outline look hand-drawn.", { default: 1 }),
      order: { t: "enum", values: ["source", "size", "x", "y"], doc: "Drawing order of the pieces: as in the source, biggest first, left to right, or top to bottom.", default: "source" },
      backdrop: { t: "boolean", doc: "A base layer, like a map: later drawings may sit on it and cross it (pins on a coast, a route over the sea). The gate stops checking them against it.", default: false },
      ...DRAW,
    },
    oneOf: [["d"], ["file"], ["shape"]],
  },
  arrow: {
    doc: "An arrow. Ends given as ids attach to the edge of that drawing.",
    fields: {
      from: { t: "target", required: true, doc: "An earlier id, or [x, y]." },
      to: { t: "target", required: true, doc: "An earlier id, or [x, y]." },
      curve: num(-0.6, 0.6, "Bend as a share of the length; the visible bow is about half of it, so 0.2 bows by a tenth of the length. Negative bends to the left of the direction of travel.", { default: 0 }),
      ...DRAW,
    },
  },
  underline: {
    doc: "Underline an earlier drawing (for text: along its baseline).",
    fields: {
      target: { t: "ref", required: true, doc: "An earlier id." },
      twice: { t: "boolean", doc: "Flick back for a double stroke.", default: false },
      ...DRAW,
    },
  },
  circle: {
    doc: "Circle an earlier drawing.",
    fields: {
      target: { t: "ref", required: true, doc: "An earlier id." },
      pad: num(0, 200, "Space between the drawing and the loop.", { default: 28 }),
      ...DRAW,
    },
  },
  check: {
    doc: "A check mark, either to the right of an earlier drawing or at (x, y).",
    fields: {
      size: num(20, 300, "Height of the mark.", { required: true }),
      target: { t: "ref", doc: "An earlier id; the mark goes to its right." },
      x: num(-COORD, COORD, "Centre x, when there is no target."),
      y: num(-COORD, COORD, "Centre y, when there is no target."),
      ...DRAW,
    },
    oneOf: [["target"], ["x", "y"]],
  },
  annotate: {
    doc: "A callout: a short handwritten label beside a drawing, with a curved arrow pointing at it. The label goes on the first side with free space unless side is given.",
    fields: {
      target: { t: "target", required: true, doc: "An earlier id, or [x, y]." },
      text: { t: "string", min: 1, max: 120, required: true, doc: "The label. One to three short lines." },
      side: { t: "enum", values: SIDES, doc: "Where the label goes, seen from the target.", default: "auto" },
      distance: num(20, 1000, "Space between the target's edge and the label. Default: from size."),
      size: num(18, 300, "Cap height of the label.", { default: 40 }),
      font: { t: "font", doc: "Overrides style.font for the label." },
      ...DRAW,
    },
  },
  pen: {
    doc: "Pick up another marker: later actions draw in this colour and width unless they set their own. The hand leaves the frame to swap when the colour changes.",
    fields: {
      color: { t: "color", doc: `${COLORS.join(", ")} or #rrggbb.` },
      width: num(1, 30, "Marker width for shapes and marks (text keeps its own)."),
      ...pick("at", "say"),
    },
    anyOf: ["color", "width"],
  },
  point: {
    doc: "A telescopic pointer slides in, taps the target twice, and leaves. The marker steps out of frame meanwhile.",
    fields: {
      target: { t: "target", required: true, doc: "An earlier id, or [x, y]." },
      dur: num(0.6, 10, "Seconds on screen.", { default: 1.8 }),
      ...pick("at", "say", "gap"),
    },
  },
  camera: {
    doc: "Ask for a shot. Usually unnecessary: the camera frames new work by itself, zooming in to what is being written. Use it for a wide shot, a closing shot or a dramatic push-in. A leading camera action sets the opening framing.",
    fields: {
      focus: { t: "focus", required: true, doc: '"all", a list of earlier ids, or a box {x, y, w, h} centred on (x, y), like rect.' },
      zoom: num(0.3, 3, "Force this zoom instead of fitting the focus."),
      dur: num(0.3, 8, "Seconds the move takes. Default: from the distance."),
      pad: num(0, 0.4, "Margin around the focus as a share of the frame.", { default: 0.12 }),
      hold: { t: "boolean", doc: "Keep this shot while the drawings after it are made, until the next camera action. A drawing with camera auto or follow still moves it.", default: false },
      ...pick("at", "say", "gap"),
    },
  },
  stop: {
    doc: "Hold for a while: seconds or minutes. Over 1.2 s the marker leaves the frame. With freeze the camera also stops drifting.",
    fields: {
      dur: { t: "time", max: MAX_STOP, required: true, doc: `How long: ${TIME_DOC}. At most ${MAX_STOP / 60} minutes.` },
      freeze: { t: "boolean", doc: "Hold the camera dead still (no handheld drift).", default: false },
      ...pick("at", "say"),
    },
  },
};

/** Names agents reach for, and the action that does it. */
export const ACTION_ALIASES: Record<string, string> = {
  pause: "stop", wait: "stop", hold: "stop", sleep: "stop", delay: "stop", freeze: "stop",
  text: "write", title: "write", handwrite: "write",
  box: "rect", rectangle: "rect", square: "rect",
  oval: "ellipse",
  draw: "path", freehand: "path", sketch: "path", svg: "path", doodle: "path", curve: "path",
  label: "annotate", callout: "annotate", note: "annotate", annotation: "annotate", hint: "annotate",
  marker: "pen", color: "pen", colour: "pen",
  pointer: "point", tap: "point",
  zoom: "camera", pan: "camera", focus: "camera", shot: "camera",
  tick: "check", checkmark: "check",
  highlight: "underline",
  narrate: "say (a field on any action, not an action)", speak: "say (a field on any action, not an action)",
};

export const STYLE: Record<string, Field> = {
  theme: {
    t: "enum",
    values: THEME_NAMES,
    doc: "The board: whiteboard (white, marker), chalkboard (black slate, chalk) or greenboard (green slate, chalk). Named colours follow it, so black and white both draw white chalk on slate.",
    default: "whiteboard",
  },
  font: { t: "font", doc: "Handwriting font for every write (see `whiteboard fonts`).", default: "EMSTech" },
  messiness: num(0, 1, "0 = typeset letters, 1 = loose hand.", { default: 0.8 }),
  wear: num(0, 1, "0 = brand-new board, 1 = used daily (grain, eraser swirls, ghost writing).", { default: 0.6 }),
  workZoom: num(0.5, 3, "Zoom the camera settles at when it moves to new work.", { default: 1.35 }),
  handSpeed: num(0.25, 4, "Hand speed for the whole video, multiplied with each action's speed.", { default: 1 }),
};

export const VIDEO: Record<string, Field> = {
  width: num(320, 3840, "Frame width.", { int: true, even: true, default: 1920 }),
  height: num(320, 3840, "Frame height.", { int: true, even: true, default: 1080 }),
  fps: num(12, 60, "Frames per second.", { int: true, default: 30 }),
  end: { t: "time", max: MAX_DURATION, doc: `Fixed video length (${TIME_DOC}). Default: the last drawing plus 2.5 s, or the end of the narration plus 1 s. Refused if it would cut either off.` },
};

export const NARRATION: Record<string, Field> = {
  captions: { t: "boolean", doc: "Show the narration as subtitles at the bottom of the frame.", default: false },
  subtitles: {
    t: "file",
    kind: "subtitles",
    doc: `Real timings of the voice-over: an ${SUBTITLE_EXTS.join(" or ")} file, path relative to the scene (most text-to-speech tools write one). The say lines are matched to its cues in order, and each action waits for its line.`,
  },
  cues: { t: "cues", doc: "The same as subtitles, inline: [{start, end, text}] in seconds. whiteboard fills this in from subtitles." },
  clips: {
    t: "dir",
    doc: `Folder (relative to the scene) with one voice clip per say line, numbered from 1: 1.wav, 2.wav... (001.mp3, line-2.m4a and the like work too; ${AUDIO_EXTS.join(" ")}). Each line then lasts exactly as long as its clip and the drawing waits for it, so voice and drawing cannot drift. The easiest way to add a voice-over.`,
  },
  lineDurations: {
    t: "durations",
    doc: "Seconds each say line takes, in order. whiteboard fills this in from clips; set it yourself to time lines without audio.",
  },
  audio: {
    t: "file",
    kind: "audio",
    doc: `Voice-over audio (${AUDIO_EXTS.join(", ")}), path relative to the scene. Mixed under the marker sounds after rendering.`,
  },
  duration: num(0, 36000, "Length of the voice-over in seconds. whiteboard fills this in from audio."),
  offset: num(0, MAX_DURATION, "Seconds into the video where the voice-over and its subtitles start.", { default: 0 }),
  wpm: num(80, 300, "Speaking rate, in words per minute, used to estimate say lines when there are no subtitles.", { default: 150 }),
};

export const TOP: Record<string, string> = {
  shapes: 'Reusable shapes for path: { "name": "SVG path data" } or { "name": { "file": "map.svg" } }. Draw one with {"type": "path", "shape": "name", ...}.',
  title: "Free text, ignored by the renderer.",
  notes: "Free text, ignored by the renderer.",
  video: "Frame size, rate and optional fixed length.",
  style: "Look of the whole video.",
  narration: "Voice-over and subtitles: say lines on actions, real timings from a subtitles file, captions on or off.",
  actions: "What happens, in order. Required, 1 to 400 actions.",
};

export const MAX_ACTIONS = 400;

/** Every code the gate can return. Warnings never block a render unless --strict. */
export const CODES: Record<string, { severity: "error" | "warning"; doc: string }> = {
  "scene.invalid_json": { severity: "error", doc: "The file is not valid JSON." },
  "scene.not_object": { severity: "error", doc: "The top level is not an object." },
  "scene.no_actions": { severity: "error", doc: "actions is missing or empty." },
  "scene.too_many_actions": { severity: "error", doc: `More than ${MAX_ACTIONS} actions.` },
  "field.unknown": { severity: "error", doc: "A field the spec does not have (often a typo; the hint suggests the right name)." },
  "field.missing": { severity: "error", doc: "A required field is absent." },
  "field.type": { severity: "error", doc: "Wrong kind of value." },
  "field.range": { severity: "error", doc: "A number, length or time outside its allowed range." },
  "field.enum": { severity: "error", doc: "A value outside its allowed list." },
  "field.one_of": { severity: "error", doc: "Exactly one of the listed field groups must be given." },
  "field.any_of": { severity: "error", doc: "At least one of the listed fields must be given." },
  "action.unknown_type": { severity: "error", doc: "type is not an action (the hint names the action that does it)." },
  "color.invalid": { severity: "error", doc: "Not a palette colour or #rrggbb." },
  "font.unknown": { severity: "error", doc: "The font is not installed." },
  "time.invalid": { severity: "error", doc: 'A time that cannot be read. Use seconds, "1m30s", "1:30" or "cue:3".' },
  "time.cue_unknown": { severity: "error", doc: '"cue:N" with no narration cues, or N past the last cue.' },
  "path.invalid": { severity: "error", doc: "path d, a shape or a shape file is not usable (bad path data, unreadable SVG or GeoJSON)." },
  "path.file_missing": { severity: "error", doc: "A path or shapes file does not exist." },
  "path.needs_size": { severity: "error", doc: "A path from a file has no w or h, so it has no known size on the board." },
  "path.scale_and_fit": { severity: "error", doc: "A path has scale and w/h; use one." },
  "path.empty": { severity: "error", doc: "minSize or largest leaves nothing to draw." },
  "path.too_many": { severity: "error", doc: `A path would draw more than ${MAX_PIECES} pieces.` },
  "path.slow": { severity: "warning", doc: "A path takes more than 25 s to draw." },
  "path.skipped": { severity: "warning", doc: "Parts of an SVG file cannot be drawn (text, images, <use>) and were left out." },
  "shape.unknown": { severity: "error", doc: "path.shape names a shape that is not in the scene's shapes." },
  "text.empty": { severity: "error", doc: "Blank text." },
  "text.glyph_missing": { severity: "error", doc: "The font has no glyph for a character; the hint gives a replacement." },
  "text.marks_dropped": { severity: "warning", doc: "Arabic vowel marks (harakat) in the text are not written." },
  "text.too_many_lines": { severity: "error", doc: "More than 8 lines in one write (3 in an annotate)." },
  "text.long_line": { severity: "warning", doc: "A line over 40 characters (24 in an annotate)." },
  "id.duplicate": { severity: "error", doc: "Two actions share an id." },
  "ref.unknown": { severity: "error", doc: "A reference to an id that is never drawn before it." },
  "ref.forward": { severity: "error", doc: "A reference to an id that is drawn later; reorder." },
  "arrow.same_ends": { severity: "error", doc: "An arrow from a place to itself." },
  "camera.nothing_drawn": { severity: "error", doc: 'camera focus "all" before anything is drawn.' },
  "camera.held_offscreen": { severity: "warning", doc: "A drawing made under a held shot is partly or wholly outside the frame." },
  "color.low_contrast": { severity: "warning", doc: "A colour that barely shows on this theme's board." },
  "narration.file_missing": { severity: "error", doc: "narration.subtitles or narration.audio names a file that is not there." },
  "narration.file_type": { severity: "error", doc: "The subtitles or audio file has an extension whiteboard cannot read." },
  "narration.parse_error": { severity: "error", doc: "The subtitles file has unreadable or broken cues." },
  "narration.both": { severity: "error", doc: "Two ways of timing the voice at once (clips, subtitles, cues, audio); keep one." },
  "narration.clip_missing": { severity: "error", doc: "A say line has no clip in narration.clips, or the folder is missing." },
  "narration.clip_extra": { severity: "warning", doc: "A clip in narration.clips has no say line." },
  "narration.durations": { severity: "error", doc: "narration.lineDurations does not have one entry per say line." },
  "narration.mismatch": { severity: "error", doc: "The say lines cannot be matched to the subtitle cues (fewer cues than lines)." },
  "narration.drift": { severity: "error", doc: "The voice reaches a say line more than 2 s before its action can start." },
  "narration.behind": { severity: "warning", doc: "The voice reaches a say line 0.5 to 2 s before its action can start." },
  "narration.text_differs": { severity: "warning", doc: "A say line and the subtitle cues matched to it say different things." },
  "narration.unsynced": { severity: "warning", doc: "Voice-over audio without subtitles: drawing follows estimated timings, not the voice." },
  "narration.no_lines": { severity: "warning", doc: "captions is on but there is no say line or cue to show." },
  "narration.long_line": { severity: "warning", doc: "A say line over 220 characters: split it across the actions it talks about." },
  "narration.overlap": { severity: "warning", doc: "Two subtitle cues overlap in time." },
  "narration.no_loader": { severity: "warning", doc: "subtitles or audio could not be read here (no file access); run `whiteboard check` on the scene file." },
  "compile.failed": { severity: "error", doc: "The scene could not be laid out (report this)." },
  "layout.overlap": { severity: "error", doc: "Strokes of two drawings touch or cross (a path with backdrop: true is exempt). The hint gives the smallest move." },
  "layout.too_tight": { severity: "error", doc: "Text touches the outline of the box or ellipse around it." },
  "layout.crossing": { severity: "warning", doc: "Two arrows cross." },
  "layout.off_board": { severity: "error", doc: "A drawing reaches past ±8000." },
  "text.too_small": { severity: "error", doc: "Text under 2% of the frame height when it is written." },
  "text.small_in_final_shot": { severity: "warning", doc: "Text under 1.2% of the frame height in the last shot." },
  "timing.too_long": { severity: "error", doc: `Longer than ${MAX_DURATION} s.` },
  "timing.long": { severity: "warning", doc: `Longer than ${LONG_DURATION} s (renders take a while).` },
  "timing.late": { severity: "warning", doc: "An action cannot start at its `at` because earlier actions run long." },
  "timing.over_end": { severity: "error", doc: "video.end is earlier than the last drawing or the end of the narration." },
};
