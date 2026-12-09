// Writes public/line.wav: the steady scratch of a marker dragged along a line.
// marker.wav is a scribble (a burst every ~145 ms), which suits letters but not long strokes.
import { writeFileSync } from "node:fs";

const RATE = 22050;
const SECONDS = 4;
const FADE = 0.25;

let seed = 0x5eed;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// RBJ cookbook biquads.
function biquad(kind, f0, q, gainDb = 0) {
  const w = (2 * Math.PI * f0) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const A = 10 ** (gainDb / 40);
  let b, a;
  if (kind === "lowpass") (b = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]), (a = [1 + alpha, -2 * cos, 1 - alpha]);
  else if (kind === "highpass") (b = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2]), (a = [1 + alpha, -2 * cos, 1 - alpha]);
  else (b = [1 + alpha * A, -2 * cos, 1 - alpha * A]), (a = [1 + alpha / A, -2 * cos, 1 - alpha / A]);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => {
    const y = (b[0] * x + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2) / a[0];
    (x2 = x1), (x1 = x), (y2 = y1), (y1 = y);
    return y;
  };
}

function smoothNoise(cutoff) {
  const lp1 = biquad("lowpass", cutoff, 0.7);
  const lp2 = biquad("lowpass", cutoff, 0.7);
  return () => lp2(lp1(rand() * 2 - 1));
}

const n = Math.round((SECONDS + FADE) * RATE);
const out = new Float64Array(n);
const chain = [biquad("highpass", 800, 0.7), biquad("highpass", 800, 0.7), biquad("peaking", 2600, 0.8, 4), biquad("lowpass", 6000, 0.7), biquad("lowpass", 6000, 0.7)];
const grain = smoothNoise(70);
const drift = smoothNoise(3);
let gScale = 0, dScale = 0;
const g = new Float64Array(n), d = new Float64Array(n);
for (let i = 0; i < n; i++) {
  g[i] = grain();
  d[i] = drift();
  gScale = Math.max(gScale, Math.abs(g[i]));
  dScale = Math.max(dScale, Math.abs(d[i]));
}
for (let i = 0; i < n; i++) {
  let x = rand() * 2 - 1;
  for (const f of chain) x = f(x);
  // Friction grain plus a slow change of pressure, so it never sounds like a hiss.
  out[i] = x * (1 + 0.35 * (g[i] / gScale) + 0.15 * (d[i] / dScale));
}

// Crossfade the tail into the head so a looped stroke has no seam.
const len = SECONDS * RATE;
const fade = n - len;
for (let i = 0; i < fade; i++) {
  const k = i / fade;
  out[i] = out[i] * k + out[len + i] * (1 - k);
}

let sum = 0;
for (let i = 0; i < len; i++) sum += out[i] * out[i];
const gain = 0.028 / Math.sqrt(sum / len);

const buf = Buffer.alloc(44 + len * 2);
buf.write("RIFF", 0);
buf.writeUInt32LE(36 + len * 2, 4);
buf.write("WAVEfmt ", 8);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(1, 22);
buf.writeUInt32LE(RATE, 24);
buf.writeUInt32LE(RATE * 2, 28);
buf.writeUInt16LE(2, 32);
buf.writeUInt16LE(16, 34);
buf.write("data", 36);
buf.writeUInt32LE(len * 2, 40);
for (let i = 0; i < len; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(out[i] * gain * 32767))), 44 + i * 2);
writeFileSync(new URL("../public/line.wav", import.meta.url), buf);
console.log(`wrote public/line.wav (${SECONDS} s)`);
