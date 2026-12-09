// The board's look: its surface, the inks a named colour stands for, and whether the hand holds a
// marker or chalk. A named colour keeps its role across themes, so a scene changes theme without
// touching its colours: black and white are both the main ink, dark marker or white chalk.

export const COLORS = ["black", "blue", "red", "green", "yellow", "white"] as const;
export type ColorName = (typeof COLORS)[number];

export type Theme = {
  /** Board surface. */
  board: string;
  /** Eraser swirls, ghosts of old writing and scuffs. */
  wear: string;
  /** How strongly those show at full wear. */
  wearStrength: number;
  ink: Record<ColorName, string>;
  /** Chalk strokes, a chalk stick and chalk sounds instead of a marker. */
  chalk: boolean;
  /** Ceiling-light sheen: a glossy whiteboard shines, slate barely does. */
  glare: number;
  vignette: string;
};

const CHALK_INK: Record<ColorName, string> = {
  black: "#efeee6",
  white: "#efeee6",
  blue: "#a6d0f2",
  red: "#f5a3a3",
  green: "#b2e3a4",
  yellow: "#f6e08a",
};

export const THEMES = {
  whiteboard: {
    board: "#f3f3ef",
    wear: "#6f7b88",
    wearStrength: 1,
    ink: { black: "#22252b", white: "#22252b", blue: "#1f4fb4", red: "#cf3530", green: "#1d8049", yellow: "#b07800" },
    chalk: false,
    glare: 1,
    vignette: "#3a3f47",
  },
  chalkboard: { board: "#2a2e2d", wear: "#e4e6e0", wearStrength: 1.6, ink: CHALK_INK, chalk: true, glare: 0.18, vignette: "#0b0d0c" },
  greenboard: { board: "#234035", wear: "#e1e8e2", wearStrength: 1.6, ink: CHALK_INK, chalk: true, glare: 0.18, vignette: "#07110d" },
} satisfies Record<string, Theme>;

export type ThemeName = keyof typeof THEMES;
export const THEME_NAMES = Object.keys(THEMES) as ThemeName[];

/** A named colour in this theme's ink, or the #rrggbb as given. */
export const inkOf = (theme: Theme, c: string): string => theme.ink[c as ColorName] ?? c;

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio of two #rrggbb colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
