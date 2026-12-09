// Writes the stroke sounds in public/: line.wav, a marker dragged along a line, and the chalk
// pair, chalk-line.wav and chalk-write.wav. marker.wav, the marker's scribble for letters, is a
// recording and is not made here.
import { writeFileSync } from "node:fs";

const RATE = 22050;
const FADE = 0.25;

function makeRand(start) {
  let seed = start;
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// RBJ cookbook biquads.
function biquad(kind, f0, q, gainDb = 0) {
  const w = (2 * Math.PI * f0) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const A = 10 ** (gainDb / 40);
  let b, a;
  if (kind === "lowpass") (b = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]), (a = [1 + alpha, -2 * cos, 1 - alpha]);
  else if (kind === "highpass") (b = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2]), (a = [1 + alpha, -2 * cos, 1 - alpha]);
  else if (kind === "bandpass") (b = [alpha, 0, -alpha]), (a = [1 + alpha, -2 * cos, 1 - alpha]);
  else (b = [1 + alpha * A, -2 * cos, 1 - alpha * A]), (a = [1 + alpha / A, -2 * cos, 1 - alpha / A]);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => {
    const y = (b[0] * x + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2) / a[0];
    (x2 = x1), (x1 = x), (y2 = y1), (y1 = y);
    return y;
  };
}

function smoothNoise(rand, cutoff) {
  const lp1 = biquad("lowpass", cutoff, 0.7);
  const lp2 = biquad("lowpass", cutoff, 0.7);
  return () => lp2(lp1(rand() * 2 - 1));
}

const run = (fs) => (x) => fs.reduce((v, f) => f(v), x);

/** A slow wobble from -1 to 1, precomputed so it can be normalised. */
function wobble(rand, cutoff, n) {
  const next = smoothNoise(rand, cutoff);
  const v = Float64Array.from({ length: n }, next);
  const peak = v.reduce((m, x) => Math.max(m, Math.abs(x)), 0) || 1;
  return v.map((x) => x / peak);
}

/** A marker dragged along a line: friction grain plus a slow change of pressure, so it never sounds like a hiss. */
function markerLine(n) {
  const rand = makeRand(0x5eed);
  const chain = run([biquad("highpass", 800, 0.7), biquad("highpass", 800, 0.7), biquad("peaking", 2600, 0.8, 4), biquad("lowpass", 6000, 0.7), biquad("lowpass", 6000, 0.7)]);
  const grain = smoothNoise(rand, 70);
  const drift = smoothNoise(rand, 3);
  let gScale = 0, dScale = 0;
  const g = new Float64Array(n), d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    g[i] = grain();
    d[i] = drift();
    gScale = Math.max(gScale, Math.abs(g[i]));
    dScale = Math.max(dScale, Math.abs(d[i]));
  }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = chain(rand() * 2 - 1) * (1 + 0.35 * (g[i] / gScale) + 0.15 * (d[i] / dScale));
  return out;
}

/**
 * Chalk on slate: a dense crackle of tiny clicks where the stick catches the board's tooth, over a
 * gritty hiss. `strokes` cuts it into letter strokes, each starting with a soft tap.
 */
function chalk(n, seed, strokes) {
  const rand = makeRand(seed);
  const pressure = wobble(rand, 4, n);
  const grit = wobble(rand, 140, n);
  const click = run([biquad("highpass", 1400, 0.7), biquad("bandpass", 3300, 1.6), biquad("lowpass", 8000, 0.7)]);
  const hiss = run([biquad("highpass", 2000, 0.7), biquad("highpass", 2000, 0.7), biquad("lowpass", 7000, 0.7)]);
  const tap = run([biquad("bandpass", 900, 2.5)]);
  // On/off envelope for letter strokes: 60-220 ms of drag, 25-90 ms lifted, 8 ms ramps.
  const env = new Float64Array(n).fill(strokes ? 0 : 1);
  const taps = new Float64Array(n);
  if (strokes)
    for (let i = 0; i < n; ) {
      const on = Math.round((0.06 + rand() * 0.16) * RATE);
      const ramp = Math.round(0.008 * RATE);
      taps[i] = 0.6 + rand() * 0.4;
      for (let k = 0; k < on && i + k < n; k++) env[i + k] = Math.min(1, k / ramp, (on - k) / ramp);
      i += on + Math.round((0.025 + rand() * 0.065) * RATE);
    }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const density = 650 * (1 + 0.5 * pressure[i]);
    const hit = rand() < density / RATE ? (0.25 + 0.75 * rand() ** 2) * (rand() < 0.5 ? -1 : 1) : 0;
    const bed = hiss(rand() * 2 - 1) * (0.55 + 0.45 * grit[i]);
    out[i] = (click(hit * 4) + bed * 0.8) * env[i] * (0.8 + 0.2 * pressure[i]) + tap(taps[i] * 3);
  }
  return out;
}

/** Crossfade the tail into the head so a looped stroke has no seam, then scale to `rms`. */
function finish(out, seconds, rms) {
  const len = seconds * RATE;
  const fade = out.length - len;
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    out[i] = out[i] * k + out[len + i] * (1 - k);
  }
  let sum = 0;
  for (let i = 0; i < len; i++) sum += out[i] * out[i];
  const gain = rms / Math.sqrt(sum / len);
  return out.subarray(0, len).map((x) => x * gain);
}

function writeWav(name, samples) {
  const len = samples.length;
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
  for (let i = 0; i < len; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  writeFileSync(new URL(`../public/${name}`, import.meta.url), buf);
  console.log(`wrote public/${name} (${(len / RATE).toFixed(0)} s)`);
}

const frames = (seconds) => Math.round((seconds + FADE) * RATE);
writeWav("line.wav", finish(markerLine(frames(4)), 4, 0.028));
writeWav("chalk-line.wav", finish(chalk(frames(4), 0xc4a1, false), 4, 0.03));
writeWav("chalk-write.wav", finish(chalk(frames(6), 0xc4a2, true), 6, 0.028));
