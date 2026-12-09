import React, { useMemo } from "react";
import { staticFile } from "remotion";
import { layoutText } from "../engine/font";
import { toPath } from "../engine/geometry";
import { rng } from "../engine/random";
import type { Theme } from "../engine/theme";

const GHOST_WORDS = [
  "TODO", "x + y = 12", "rapat jam 3", "v2 ?", "API", "deadline", "sprint 4", "-> deploy", "cek lagi", "f(x)",
  "SELESAI", "1. 2. 3.", "draft", "DB", "jangan dihapus", "user", "login", "?", "OK", "beta",
];

/**
 * The board surface in world space. `wear` (0 = brand new, 1 = a board used daily)
 * scales the grain, eraser swirls and ghosts of old writing that never fully wiped off.
 */
export const BoardSurface: React.FC<{ wear: number; font?: string; theme: Theme }> = ({ wear, font, theme }) => {
  const { swirls, ghosts, scuffs } = useMemo(() => {
    const r = rng(1234);
    const swirls = Array.from({ length: 40 }, (_, i) => {
      // An eraser goes back and forth: a zigzag that drifts along a gentle arc.
      const x = (r() - 0.5) * 6400;
      const y = (r() - 0.5) * 3800;
      const len = 300 + r() * 700;
      const amp = 40 + r() * 90;
      const turns = 3 + Math.floor(r() * 5);
      const ang = (r() - 0.5) * 0.5;
      const pts: string[] = [];
      for (let k = 0; k <= turns * 8; k++) {
        const u = k / (turns * 8);
        const along = u * len;
        const across = Math.sin(u * turns * Math.PI * 2) * amp + Math.sin(u * Math.PI) * amp * 0.6;
        pts.push(`${(x + along * Math.cos(ang) - across * Math.sin(ang)).toFixed(0)} ${(y + along * Math.sin(ang) + across * Math.cos(ang)).toFixed(0)}`);
      }
      return { key: i, d: "M" + pts.join("L"), w: 50 + r() * 70, o: 0.035 + r() * 0.05 };
    });
    const ghosts = Array.from({ length: 34 }, (_, i) => {
      const lay = layoutText(GHOST_WORDS[i % GHOST_WORDS.length], {
        x: (r() - 0.5) * 6000,
        y: (r() - 0.5) * 3600,
        size: 40 + r() * 70,
        font,
        seed: i * 7 + 1,
      });
      // Erased writing survives in patches: drop some strokes entirely.
      const d = lay.strokes.filter(() => r() > 0.3).map(toPath).join("");
      return { key: i, d, w: 5 + r() * 4, o: 0.05 + r() * 0.06 };
    });
    const scuffs = Array.from({ length: 30 }, (_, i) => {
      const x = (r() - 0.5) * 5600;
      const y = (r() - 0.5) * 3400;
      const len = 60 + r() * 220;
      const a = (r() - 0.5) * 0.8;
      return { key: i, d: `M${x} ${y} q ${len / 2} ${(r() - 0.5) * 40} ${len * Math.cos(a)} ${len * Math.sin(a)}`, o: 0.05 + r() * 0.06 };
    });
    return { swirls, ghosts, scuffs };
  }, [font]);

  const k = wear * theme.wearStrength;
  return (
    <g>
      <rect x={-20000} y={-20000} width={40000} height={40000} fill={theme.board} />
      <rect x={-20000} y={-20000} width={40000} height={40000} fill={theme.chalk ? "url(#board-dust)" : "url(#board-texture)"} opacity={Math.min(1, wear * 1.1)} />
      <g filter="url(#eraser-blur)" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {swirls.map((s) => (
          <path key={s.key} d={s.d} stroke={theme.wear} strokeWidth={s.w} opacity={s.o * k} />
        ))}
      </g>
      <g filter="url(#ghost-blur)" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {ghosts.map((g) => (
          <path key={g.key} d={g.d} stroke={theme.wear} strokeWidth={g.w} opacity={g.o * k} />
        ))}
        {scuffs.map((s) => (
          <path key={s.key} d={s.d} stroke={theme.wear} strokeWidth={4} opacity={s.o * k} />
        ))}
      </g>
    </g>
  );
};

/** Screen-space light: two soft sheen bands from ceiling lights that slide against the camera, plus vignette. */
export const Glare: React.FC<{ x: number; y: number; W: number; H: number; strength: number }> = ({ x, y, W, H, strength }) => {
  const gx = W * 0.3 - x * 0.06;
  const gy = H * 0.15 - y * 0.04;
  return (
    <g pointerEvents="none">
      <ellipse cx={gx} cy={gy} rx={W * 0.5} ry={H * 0.36} fill="url(#glare)" opacity={strength} />
      <ellipse cx={gx + W * 0.62} cy={gy + H * 0.55} rx={W * 0.32} ry={H * 0.12} transform={`rotate(-14 ${gx + W * 0.62} ${gy + H * 0.55})`} fill="url(#glare)" opacity={0.55 * strength} />
      <rect width={W} height={H} fill="url(#vignette)" />
    </g>
  );
};

export const BoardDefs: React.FC<{ vignette: string; chalk: boolean }> = ({ vignette, chalk }) => (
  <defs>
    <pattern id="board-texture" patternUnits="userSpaceOnUse" width={1024} height={1024}>
      <image href={staticFile("board-texture.png")} width={1024} height={1024} />
    </pattern>
    {/* The same wear as pale chalk dust, for slate. */}
    <filter id="dust" colorInterpolationFilters="sRGB">
      <feColorMatrix type="matrix" values="0 0 0 0 0.9  0 0 0 0 0.91  0 0 0 0 0.89  0 0 0 1.5 0" />
    </filter>
    <pattern id="board-dust" patternUnits="userSpaceOnUse" width={1024} height={1024}>
      <image href={staticFile("board-texture.png")} width={1024} height={1024} filter="url(#dust)" />
    </pattern>
    {/* A felt eraser leaves chalk as a broad haze, not the zigzag of its path. */}
    <filter id="eraser-blur" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation={chalk ? 34 : 14} />
    </filter>
    <filter id="ghost-blur" x="-10%" y="-10%" width="120%" height="120%">
      <feGaussianBlur stdDeviation="2.2" />
    </filter>
    <radialGradient id="glare">
      <stop offset="0" stopColor="#ffffff" stopOpacity="0.6" />
      <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
    </radialGradient>
    <radialGradient id="vignette" cx="0.5" cy="0.48" r="0.75">
      <stop offset="0.55" stopColor={vignette} stopOpacity="0" />
      <stop offset="1" stopColor={vignette} stopOpacity="0.2" />
    </radialGradient>
    {/* Dry-marker edge: a hair of displacement so lines are not vector-perfect. */}
    <filter id="marker-ink" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="2" seed="4" result="n" />
      <feDisplacementMap in="SourceGraphic" in2="n" scale="2.2" xChannelSelector="R" yChannelSelector="G" />
    </filter>
    {/* Chalk: a ragged edge, and grain where the stick skips over the slate's tooth. */}
    <filter id="chalk-ink" x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.75" numOctaves="2" seed="9" result="grain" />
      <feDisplacementMap in="SourceGraphic" in2="grain" scale="3.5" xChannelSelector="R" yChannelSelector="G" result="rough" />
      <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  4 0 0 0 -1.25" result="tooth" />
      <feComposite in="rough" in2="tooth" operator="in" />
    </filter>
  </defs>
);
