// Builds what the skill ships: site/ (the Remotion bundle) and scripts/whiteboard.mjs (the CLI).
// Usage: node scripts/build-skill.mjs [--check]
//   --check  fail when the committed files differ from a fresh build
import { bundle } from "@remotion/bundler";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const skill = join(root, "skills", "whiteboard-video");
const check = process.argv.includes("--check");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const pinned = JSON.parse(readFileSync(join(skill, "remotion", "package.json"), "utf8")).dependencies["@remotion/renderer"];
if (pinned !== pkg.dependencies["@remotion/renderer"])
  throw new Error(`skills/whiteboard-video/remotion pins @remotion/renderer ${pinned}, but the site is built with ${pkg.dependencies["@remotion/renderer"]}`);

const tmp = mkdtempSync(join(tmpdir(), "whiteboard-build-"));

console.log("› bundling the site");
await bundle({
  entryPoint: join(root, "src", "remotion", "index.ts"),
  outDir: join(tmp, "site"),
  publicDir: join(root, "public"),
  // Readable output with no source maps, so the shipped bundle can be reviewed.
  webpackOverride: (c) => ({ ...c, devtool: false, optimization: { ...c.optimization, minimize: false } }),
});

// Numbered chunks are lazy imports only the Studio loads; renders never fetch them.
for (const f of readdirSync(join(tmp, "site"))) if (/^\d+\.bundle\.js$/.test(f)) rmSync(join(tmp, "site", f));

console.log("› bundling the CLI");
await build({
  entryPoints: [join(root, "src", "cli", "main.ts")],
  outfile: join(tmp, "whiteboard.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  define: { VERSION: JSON.stringify(pkg.version) },
  banner: { js: "#!/usr/bin/env node\n// Generated from src/ by scripts/build-skill.mjs. Edit the sources, not this file." },
  logLevel: "warning",
});

console.log("› bundling face detection");
await build({
  entryPoints: [join(root, "src", "trace", "detect.ts")],
  outfile: join(tmp, "face", "face.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  // face-api imports all of TensorFlow.js; only the core and the plain-JS CPU backend are needed.
  alias: {
    "@tensorflow/tfjs/dist/index.js": join(root, "src", "trace", "tfjs.ts"),
    "@tensorflow/tfjs-backend-wasm/dist/index.js": join(root, "src", "trace", "none.ts"),
    "@tensorflow/tfjs-backend-webgl/dist/index.js": join(root, "src", "trace", "none.ts"),
  },
  banner: {
    js: [
      "// Generated from src/trace/detect.ts by scripts/build-skill.mjs: face-api (MIT) and TensorFlow.js (Apache-2.0).",
      'import { createRequire as __createRequire } from "node:module";',
      "const require = __createRequire(import.meta.url);",
    ].join("\n"),
  },
  logLevel: "error",
});
const models = join(root, "node_modules", "@vladmandic", "face-api", "model");
for (const name of ["tiny_face_detector_model", "face_landmark_68_model"])
  for (const f of [`${name}.bin`, `${name}-weights_manifest.json`]) cpSync(join(models, f), join(tmp, "face", "face-models", f));

const files = (dir) =>
  readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => statSync(join(dir, f)).isFile())
    .sort();
const digest = (dir, list) => {
  const h = createHash("sha256");
  for (const f of list) h.update(f).update(readFileSync(join(dir, f)));
  return h.digest("hex");
};

const targets = [
  { built: join(tmp, "site"), dest: join(skill, "site") },
  { built: join(tmp, "whiteboard.mjs"), dest: join(skill, "scripts", "whiteboard.mjs") },
  { built: join(tmp, "face", "face.mjs"), dest: join(skill, "scripts", "face.mjs") },
  { built: join(tmp, "face", "face-models"), dest: join(skill, "scripts", "face-models") },
];

if (check) {
  const stale = targets.filter(({ built, dest }) => {
    if (!existsSync(dest)) return true;
    if (statSync(built).isFile()) return !readFileSync(built).equals(readFileSync(dest));
    const a = files(built);
    const b = files(dest);
    return a.join() !== b.join() || digest(built, a) !== digest(dest, b);
  });
  rmSync(tmp, { recursive: true, force: true });
  if (stale.length) {
    console.error(`out of date: ${stale.map((t) => relative(root, t.dest)).join(", ")}; run npm run build`);
    process.exit(1);
  }
  console.log("✓ the skill's built files match the sources");
} else {
  for (const { built, dest } of targets) {
    rmSync(dest, { recursive: true, force: true });
    cpSync(built, dest, { recursive: true });
  }
  rmSync(tmp, { recursive: true, force: true });
  const size = (p) => (statSync(p).isFile() ? statSync(p).size : files(p).reduce((n, f) => n + statSync(join(p, f)).size, 0));
  for (const { dest } of targets) console.log(`✓ ${relative(root, dest)} (${(size(dest) / 1e6).toFixed(1)} MB)`);
}
