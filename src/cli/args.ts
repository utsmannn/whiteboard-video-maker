// A small argument parser that refuses what it does not know, with a suggestion.

export class UsageError extends Error {
  constructor(
    message: string,
    public hint?: string,
  ) {
    super(message);
  }
}

export type FlagSpec = Record<string, { value: boolean; short?: string; doc: string }>;

export type Parsed = { positional: string[]; flags: Record<string, string | true> };

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

export function suggest(word: string, options: string[]): string | undefined {
  let best: string | undefined;
  let bestD = Infinity;
  for (const o of options) {
    const d = editDistance(word, o);
    if (d < bestD) [best, bestD] = [o, d];
  }
  return best && bestD <= Math.max(2, Math.floor(word.length / 3)) ? best : undefined;
}

export function parse(argv: string[], spec: FlagSpec): Parsed {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  const byShort = Object.fromEntries(Object.entries(spec).flatMap(([k, v]) => (v.short ? [[v.short, k]] : [])));
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (a === "-" || !a.startsWith("-")) {
      positional.push(a);
      continue;
    }
    let name: string;
    let inline: string | undefined;
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      name = eq > 0 ? a.slice(2, eq) : a.slice(2);
      inline = eq > 0 ? a.slice(eq + 1) : undefined;
    } else {
      name = byShort[a.slice(1)];
      if (!name) throw new UsageError(`unknown option ${a}`, `Options: ${Object.keys(spec).map((k) => `--${k}`).join(", ")}.`);
    }
    const f = spec[name];
    if (!f) {
      const s = suggest(name, Object.keys(spec));
      throw new UsageError(`unknown option --${name}`, s ? `did you mean --${s}?` : `Options: ${Object.keys(spec).map((k) => `--${k}`).join(", ") || "none"}.`);
    }
    if (!f.value) {
      if (inline !== undefined) throw new UsageError(`--${name} takes no value`);
      flags[name] = true;
      continue;
    }
    const v = inline ?? argv[++i];
    if (v === undefined) throw new UsageError(`--${name} needs a value`, f.doc);
    flags[name] = v;
  }
  return { positional, flags };
}

export function num(flags: Parsed["flags"], name: string, min: number, max: number, int = false): number | undefined {
  const v = flags[name];
  if (v === undefined) return undefined;
  const n = Number(v);
  if (v === true || !Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n)))
    throw new UsageError(`--${name} must be ${int ? "a whole number" : "a number"} from ${min} to ${max}, got ${v === true ? "nothing" : v}`);
  return n;
}
