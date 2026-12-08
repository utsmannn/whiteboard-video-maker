// Rendering needs the pre-built site, @remotion/renderer and the Chrome that Remotion downloads.
import { spawnSync } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export class RuntimeError extends Error {
  constructor(
    message: string,
    public hint?: string,
  ) {
    super(message);
  }
}

export const home = () => join(homedir(), ".cache", "whiteboard");
const ownDir = () => join(home(), "remotion");

const here = dirname(fileURLToPath(import.meta.url));

// Runs from <skill>/scripts once built, from src/cli in development.
function skillDir(): string {
  for (const dir of [resolve(here, ".."), resolve(here, "../../skills/whiteboard-video")])
    if (existsSync(join(dir, "site", "index.html"))) return dir;
  throw new RuntimeError(`the pre-built site is missing next to ${here}`, "Reinstall the skill, or run `npm run build` in the repository.");
}

export const site = () => join(skillDir(), "site");

// The site is built with this version, and `setup` installs it.
export function pinnedVersion(): string {
  return JSON.parse(readFileSync(join(skillDir(), "remotion", "package.json"), "utf8")).dependencies["@remotion/renderer"];
}

const npm = process.platform === "win32" ? "npm.cmd" : "npm";

export type Remotion = {
  renderer: typeof import("@remotion/renderer");
  version: string;
  /** The @remotion/renderer package folder. */
  dir: string;
  source: "whiteboard" | "project" | "global";
  /** Remotion keeps its Chrome in node_modules/.remotion under this folder. */
  browserRoot: string;
  /** Holds ffmpeg and ffprobe. */
  binaries: string;
};

function compositorPackage(): string | undefined {
  const musl = () => {
    const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined;
    return !report?.header?.glibcVersionRuntime;
  };
  switch (`${process.platform}-${process.arch}`) {
    case "darwin-arm64":
      return "@remotion/compositor-darwin-arm64";
    case "darwin-x64":
      return "@remotion/compositor-darwin-x64";
    case "linux-x64":
      return musl() ? "@remotion/compositor-linux-x64-musl" : "@remotion/compositor-linux-x64-gnu";
    case "linux-arm64":
      return musl() ? "@remotion/compositor-linux-arm64-musl" : "@remotion/compositor-linux-arm64-gnu";
    case "win32-x64":
      return "@remotion/compositor-win32-x64-msvc";
  }
  return undefined;
}

type Candidate = { dir: string; source: Remotion["source"]; browserRoot: string };

function globalRoot(): string | undefined {
  const r = spawnSync(npm, ["root", "-g"], { encoding: "utf8", shell: process.platform === "win32" });
  const dir = r.status === 0 ? r.stdout.trim() : "";
  return dir || undefined;
}

// Best first.
function candidates(): Candidate[] {
  const list: Candidate[] = [];
  const own = join(ownDir(), "node_modules", "@remotion", "renderer");
  if (existsSync(join(own, "package.json"))) list.push({ dir: own, source: "whiteboard", browserRoot: ownDir() });
  try {
    const pkg = createRequire(join(process.cwd(), "noop.js")).resolve("@remotion/renderer/package.json");
    const dir = dirname(pkg);
    // dir is <root>/node_modules/@remotion/renderer.
    if (dir !== own) list.push({ dir, source: "project", browserRoot: resolve(dir, "../../..") });
  } catch {}
  const g = globalRoot();
  if (g && existsSync(join(g, "@remotion", "renderer", "package.json")))
    list.push({ dir: join(g, "@remotion", "renderer"), source: "global", browserRoot: join(home(), "global") });
  return list;
}

const match = (file: string, re: RegExp) => {
  try {
    return re.exec(readFileSync(file, "utf8"))?.[1];
  } catch {
    return undefined;
  }
};

function unusable(c: Candidate): string | undefined {
  const version = JSON.parse(readFileSync(join(c.dir, "package.json"), "utf8")).version as string;
  if (!version.startsWith("4.")) return `version ${version}; whiteboard needs Remotion 4`;
  // Checked before any Chrome download; setup's trial render catches what this misses.
  const wants = match(join(c.dir, "dist", "set-props-and-env.js"), /requiredVersion = '(\d+)'/);
  const ours = match(join(site(), "index.html"), /siteVersion = '(\d+)'/);
  if (wants && ours && wants !== ours) return `version ${version} reads site format ${wants}, and whiteboard's site is format ${ours}`;
  const comp = compositorPackage();
  if (!comp) return `Remotion has no renderer for ${process.platform}-${process.arch}`;
  try {
    createRequire(join(c.dir, "package.json")).resolve(`${comp}/package.json`);
  } catch {
    return `${comp} is not installed next to it`;
  }
  return undefined;
}

function load(c: Candidate): Remotion {
  const req = createRequire(join(c.dir, "package.json"));
  const version = JSON.parse(readFileSync(join(c.dir, "package.json"), "utf8")).version as string;
  const binaries = (req(compositorPackage()!) as { dir: string }).dir;
  return { renderer: req(c.dir), version, dir: c.dir, source: c.source, browserRoot: c.browserRoot, binaries };
}

export type Found = { remotion?: Remotion; skipped: { dir: string; source: string; reason: string }[] };

export function findRemotion(): Found {
  const skipped: Found["skipped"] = [];
  for (const c of candidates()) {
    const reason = unusable(c);
    if (!reason) return { remotion: load(c), skipped };
    skipped.push({ dir: c.dir, source: c.source, reason });
  }
  return { skipped };
}

let cached: Remotion | undefined;

// Never installs: only `setup` does.
export function remotion(): Remotion {
  if (cached) return cached;
  const found = findRemotion();
  if (!found.remotion)
    throw new RuntimeError(
      "rendering needs Remotion, and none was found on this machine",
      `Run \`whiteboard setup\` to install @remotion/renderer ${pinnedVersion()} into ${ownDir()}.`,
    );
  return (cached = found.remotion);
}

export function installRemotion(log: (s: string) => void): Remotion {
  const dir = ownDir();
  const manifest = join(skillDir(), "remotion");
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(manifest, "package.json"), join(dir, "package.json"));
  copyFileSync(join(manifest, "package-lock.json"), join(dir, "package-lock.json"));
  log(`installing @remotion/renderer ${pinnedVersion()} into ${dir} (npm ci)...`);
  // npm writes to stderr so --json output on stdout stays clean.
  const r = spawnSync(npm, ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier", "--loglevel=error"], { cwd: dir, stdio: ["ignore", 2, 2], shell: process.platform === "win32" });
  if (r.error) throw new RuntimeError(`could not run npm: ${r.error.message}`, "Install Node.js 18 or newer, which comes with npm.");
  if (r.status !== 0) throw new RuntimeError(`npm ci failed in ${dir} (exit ${r.status})`, "Check the network, then run `whiteboard setup` again.");
  const c: Candidate = { dir: join(dir, "node_modules", "@remotion", "renderer"), source: "whiteboard", browserRoot: dir };
  const reason = unusable(c);
  if (reason) throw new RuntimeError(`the Remotion just installed in ${dir} cannot be used: ${reason}`);
  return (cached = load(c));
}

// Remotion puts its browser under the working folder, hence the chdir.
export async function ensureChrome(rm: Remotion, log: (s: string) => void): Promise<string> {
  mkdirSync(rm.browserRoot, { recursive: true });
  if (!existsSync(join(rm.browserRoot, "package.json"))) writeFileSync(join(rm.browserRoot, "package.json"), '{ "private": true }\n');
  const prev = process.cwd();
  process.chdir(rm.browserRoot);
  try {
    let last = -1;
    let started = false;
    const status = await rm.renderer.ensureBrowser({
      logLevel: "error",
      // Newer Remotion versions call this even when no download follows.
      onBrowserDownload: () => ({
        version: null,
        onProgress: ({ percent }: { percent: number }) => {
          if (!started) log(`downloading Chrome headless shell for Remotion ${rm.version} into ${join(rm.browserRoot, "node_modules", ".remotion")}...`);
          started = true;
          const pct = Math.floor(percent * 100);
          if (pct >= last + 10) log(`  chrome ${(last = pct)}%`);
        },
      }),
    });
    if (status.type !== "local-puppeteer-browser" && status.type !== "user-defined-path") throw new RuntimeError(`Remotion could not provide a browser (${status.type})`);
    return status.path;
  } finally {
    process.chdir(prev);
  }
}

type Ready = { renderer: string; version: string; chrome: string };
const readyFile = () => join(home(), "ready.json");

function readyList(): Ready[] {
  try {
    return JSON.parse(readFileSync(readyFile(), "utf8"));
  } catch {
    return [];
  }
}

// setup records each Remotion and Chrome pair after a trial render works.
export function markReady(rm: Remotion, chrome: string) {
  const list = readyList().filter((r) => r.renderer !== rm.dir);
  list.push({ renderer: rm.dir, version: rm.version, chrome });
  mkdirSync(home(), { recursive: true });
  writeFileSync(readyFile(), JSON.stringify(list, null, 2) + "\n");
}

export function readyChrome(rm: Remotion): string | undefined {
  const hit = readyList().find((r) => r.renderer === rm.dir && r.version === rm.version);
  return hit && existsSync(hit.chrome) ? hit.chrome : undefined;
}

export function chrome(rm: Remotion): string {
  const path = readyChrome(rm);
  if (!path)
    throw new RuntimeError(`rendering with the Remotion at ${rm.dir} (${rm.version}) is not set up yet`, "Run `whiteboard setup`: it tries a render and has Remotion download Chrome when it is missing.");
  return path;
}

export function tool(rm: Remotion, name: "ffmpeg" | "ffprobe") {
  const exe = join(rm.binaries, process.platform === "win32" ? `${name}.exe` : name);
  // The binaries load their dylibs by plain name; Remotion sets this too.
  const env = process.platform === "darwin" ? { ...process.env, DYLD_LIBRARY_PATH: rm.binaries } : process.env;
  return { exe, opts: { cwd: rm.binaries, env, encoding: "utf8" as const } };
}

// undefined when the file is not uncompressed WAV.
function wavSeconds(file: string): number | undefined {
  const fd = openSync(file, "r");
  try {
    const head = Buffer.alloc(12);
    if (readSync(fd, head, 0, 12, 0) < 12 || head.toString("ascii", 0, 4) !== "RIFF" || head.toString("ascii", 8, 12) !== "WAVE") return undefined;
    const size = statSync(file).size;
    let pos = 12;
    let byteRate = 0;
    const chunk = Buffer.alloc(16);
    while (pos + 8 <= size) {
      readSync(fd, chunk, 0, 16, pos);
      const id = chunk.toString("ascii", 0, 4);
      const len = chunk.readUInt32LE(4);
      if (id === "fmt ") {
        if (![1, 3, 0xfffe].includes(chunk.readUInt16LE(8))) return undefined; // compressed: leave it to ffprobe
        const rest = Buffer.alloc(16);
        readSync(fd, rest, 0, 16, pos + 8);
        byteRate = rest.readUInt32LE(8);
      } else if (id === "data") {
        if (!byteRate) return undefined;
        // Streamed WAVs write 0 or 0xFFFFFFFF as the data size.
        const bytes = len === 0 || len === 0xffffffff ? size - pos - 8 : Math.min(len, size - pos - 8);
        return bytes > 0 ? bytes / byteRate : undefined;
      }
      pos += 8 + len + (len % 2);
    }
    return undefined;
  } finally {
    closeSync(fd);
  }
}

function ffprobeSeconds(exe: string, file: string, opts: object = { encoding: "utf8" }): number {
  const r = spawnSync(exe, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], opts as { encoding: "utf8" });
  const secs = Number((r.stdout ?? "").trim());
  return r.status === 0 && Number.isFinite(secs) && secs > 0 ? secs : NaN;
}

// NaN when the file is not audio. Non-WAV files need ffprobe, Remotion's or the system's.
export function probeSeconds(file: string): number {
  const wav = wavSeconds(file);
  if (wav !== undefined) return wav;
  const rm = findRemotion().remotion;
  if (rm) {
    const t = tool(rm, "ffprobe");
    return ffprobeSeconds(t.exe, file, t.opts);
  }
  const r = spawnSync("ffprobe", ["-version"], { encoding: "utf8" });
  if (r.error) throw new RuntimeError(`cannot measure ${file}: it is not a WAV file, and there is no ffprobe to read it`, "Convert it to WAV, or run `whiteboard setup` (Remotion comes with ffprobe).");
  return ffprobeSeconds("ffprobe", file);
}

export function sizeOf(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}
