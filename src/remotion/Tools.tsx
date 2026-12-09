import React from "react";
import { Easing } from "remotion";
import { clamp } from "../engine/geometry";
import type { PointerGesture } from "../engine/timeline";

/**
 * A whiteboard marker, drawn with its tip at (0, 0) and its body running along +x.
 * The caller rotates it so the body trails down-right, like a right hand holding it.
 */
const MarkerBody: React.FC<{ color: string }> = ({ color }) => (
  <g>
    <path d="M0 0 C3 -4 8 -5 13 -5 L13 5 C8 5 3 4 0 0 Z" fill={color} />
    <path d="M12 -6 L44 -15 L44 15 L12 6 Z" fill="url(#marker-cone)" />
    <rect x={43} y={-17} width={9} height={34} rx={2} fill={color} opacity={0.9} />
    <rect x={51} y={-19} width={200} height={38} rx={7} fill="url(#marker-barrel)" />
    <rect x={92} y={-19} width={70} height={38} fill={color} opacity={0.88} />
    <rect x={96} y={-19} width={2} height={38} fill="#fff" opacity={0.35} />
    <rect x={238} y={-21} width={84} height={42} rx={9} fill={color} />
    <rect x={238} y={-21} width={84} height={42} rx={9} fill="url(#marker-cap-shade)" />
    <rect x={248} y={-27} width={62} height={7} rx={3} fill={color} />
    <rect x={51} y={-15} width={186} height={5} rx={2.5} fill="#fff" opacity={0.7} />
  </g>
);

/** A stick of chalk, its tip worn round against the board, at (0, 0) with the body along +x. */
const ChalkBody: React.FC<{ color: string }> = ({ color }) => (
  <g>
    <path d="M0 0 C1 -6 7 -10 15 -11 L150 -11 C155 -11 158 -6 158 0 C158 6 155 11 150 11 L15 11 C7 10 1 6 0 0 Z" fill={color} />
    <path d="M0 0 C1 -6 7 -10 15 -11 L150 -11 C155 -11 158 -6 158 0 C158 6 155 11 150 11 L15 11 C7 10 1 6 0 0 Z" fill="url(#chalk-shade)" />
    <ellipse cx={155} cy={0} rx={3} ry={10} fill="#000" opacity={0.1} />
    <path d="M40 -11 l3 3 M88 -11 l-2 4 M118 11 l3 -4" stroke="#000" strokeWidth={1.2} opacity={0.12} />
  </g>
);

const ChalkShadow: React.FC = () => <rect x={0} y={-11} width={158} height={22} rx={10} fill="#000" />;

const MarkerShadow: React.FC = () => (
  <g fill="#1a1d22">
    <path d="M0 0 L44 -15 L44 15 Z" />
    <rect x={43} y={-19} width={280} height={40} rx={10} />
  </g>
);

export const ToolDefs: React.FC = () => (
  <defs>
    <linearGradient id="marker-barrel" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#ffffff" />
      <stop offset="0.55" stopColor="#ecedeb" />
      <stop offset="1" stopColor="#c9ccce" />
    </linearGradient>
    <linearGradient id="marker-cone" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#e9ebec" />
      <stop offset="1" stopColor="#a9aeb3" />
    </linearGradient>
    <linearGradient id="marker-cap-shade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#fff" stopOpacity="0.35" />
      <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
      <stop offset="1" stopColor="#000" stopOpacity="0.28" />
    </linearGradient>
    <linearGradient id="chalk-shade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#fff" stopOpacity="0.45" />
      <stop offset="0.4" stopColor="#fff" stopOpacity="0" />
      <stop offset="1" stopColor="#000" stopOpacity="0.3" />
    </linearGradient>
    <linearGradient id="stick" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#f4f6f8" />
      <stop offset="0.45" stopColor="#b9c0c7" />
      <stop offset="1" stopColor="#6c747c" />
    </linearGradient>
    <filter id="tool-shadow" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="7" />
    </filter>
  </defs>
);

const MARKER_ANGLE = 52;

export const Marker: React.FC<{ x: number; y: number; lift: number; tilt: number; color: string; scale: number }> = ({
  x,
  y,
  lift,
  tilt,
  color,
  scale,
}) => {
  const a = MARKER_ANGLE + tilt;
  const s = scale * (1 + lift * 0.05);
  return (
    <g>
      <g
        transform={`translate(${x + 4 + lift * 26} ${y + 6 + lift * 34}) rotate(${a}) scale(${s})`}
        filter="url(#tool-shadow)"
        opacity={0.22 - lift * 0.06}
      >
        <MarkerShadow />
      </g>
      <g transform={`translate(${x} ${y}) rotate(${a}) scale(${s})`}>
        <MarkerBody color={color} />
      </g>
    </g>
  );
};

/** Chalk held like the marker; its shadow is darker, since slate is darker than a whiteboard. */
export const Chalk: React.FC<{ x: number; y: number; lift: number; tilt: number; color: string; scale: number }> = ({ x, y, lift, tilt, color, scale }) => {
  const a = MARKER_ANGLE + tilt;
  const s = scale * (1 + lift * 0.05);
  return (
    <g>
      <g transform={`translate(${x + 4 + lift * 26} ${y + 6 + lift * 34}) rotate(${a}) scale(${s})`} filter="url(#tool-shadow)" opacity={0.45 - lift * 0.1}>
        <ChalkShadow />
      </g>
      <g transform={`translate(${x} ${y}) rotate(${a}) scale(${s})`}>
        <ChalkBody color={color} />
      </g>
    </g>
  );
};

const STICK_ANGLE = 30;
const SECTIONS = [
  { len: 230, w: 5 },
  { len: 240, w: 7 },
  { len: 250, w: 9 },
];

/** A telescopic pointer that slides in from the lower right, taps twice, then leaves. */
export const Pointer: React.FC<{ g: PointerGesture; t: number; x: number; y: number; scale: number }> = ({
  g,
  t,
  x,
  y,
  scale,
}) => {
  const local = t - g.t0;
  const left = g.t1 - t;
  const inE = Easing.out(Easing.cubic)(clamp(local / 0.45, 0, 1));
  const outE = Easing.in(Easing.cubic)(clamp(1 - left / 0.4, 0, 1));
  const tap = (k: number) => Math.max(0, Math.sin(clamp((local - k) / 0.22, 0, 1) * Math.PI));
  const slide = (1 - inE) * 900 + outE * 1000 - (tap(0.5) + tap(0.85)) * 14;
  const sway = Math.sin(local * 2.1) * 3;
  const ripple = (k: number) => {
    const u = clamp((local - k) / 0.6, 0, 1);
    return u > 0 && u < 1 ? (
      <circle cx={x} cy={y} r={(12 + u * 46) * scale} fill="none" stroke="#cf3530" strokeWidth={3} opacity={(1 - u) * 0.45} />
    ) : null;
  };
  let along = 0;
  const parts = SECTIONS.map((sec, i) => {
    const el = <rect key={i} x={along} y={-sec.w / 2} width={sec.len + 6} height={sec.w} rx={sec.w / 2} fill="url(#stick)" />;
    along += sec.len;
    return el;
  });
  const body = (
    <g>
      {parts}
      <rect x={along} y={-11} width={320} height={22} rx={8} fill="#2b2f35" />
      <rect x={along + 6} y={-11} width={300} height={5} rx={2} fill="#fff" opacity={0.15} />
      <circle cx={0} cy={0} r={7} fill="#1d2025" />
    </g>
  );
  const tr = (dx: number, dy: number) =>
    `translate(${x + dx} ${y + dy}) rotate(${STICK_ANGLE}) translate(${slide} ${sway}) scale(${scale})`;
  return (
    <g>
      {ripple(0.5)}
      {ripple(0.85)}
      <g transform={tr(18, 26)} filter="url(#tool-shadow)" opacity={0.2}>
        {body}
      </g>
      <g transform={tr(0, 0)}>{body}</g>
    </g>
  );
};
