import React, { useMemo } from "react";
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { cameraAt, cameraTransform, penAt, strokePath, toScreen } from "../engine/runtime";
import { captionPages } from "../engine/narration";
import { rng } from "../engine/random";
import type { Cue } from "../engine/time";
import { THEMES } from "../engine/theme";
import { Scene, Timeline, compile } from "../engine/timeline";
import { BoardDefs, BoardSurface, Glare } from "./Board";
import { Chalk, Marker, Pointer, ToolDefs } from "./Tools";

const Ink: React.FC<{ tl: Timeline; t: number; chalk: boolean }> = ({ tl, t, chalk }) => (
  <g filter={chalk ? "url(#chalk-ink)" : "url(#marker-ink)"} strokeLinecap="round" strokeLinejoin="round" fill="none">
    {tl.strokes.map((s, i) => {
      const d = s.t0 <= t ? strokePath(s, t) : null;
      return d ? <path key={i} d={d} stroke={s.color} strokeWidth={chalk ? s.width * 1.15 : s.width} opacity={chalk ? 0.9 : 0.93} /> : null;
    })}
  </g>
);

const pageCache = new WeakMap<Timeline, Cue[]>();

/** The narration as subtitles: bottom centre, at most two lines, long cues paged. */
const Captions: React.FC<{ tl: Timeline; t: number }> = ({ tl, t }) => {
  const W = tl.width;
  const H = tl.height;
  const size = Math.round(0.04 * Math.min(W, H));
  let pages = pageCache.get(tl);
  if (!pages) {
    const perLine = Math.min(42, Math.floor((0.82 * W) / (0.52 * size)));
    pageCache.set(tl, (pages = tl.cues.flatMap((c) => captionPages(c, perLine)).sort((a, b) => a.start - b.start)));
  }
  const i = pages.findIndex((p, k) => {
    // Bridge short gaps so back-to-back cues do not blink.
    const next = pages![k + 1];
    const end = next && next.start - p.end < 0.35 ? next.start : p.end;
    return t >= p.start && t < end;
  });
  if (i < 0) return null;
  const p = pages[i];
  const prev = pages[i - 1];
  const next = pages[i + 1];
  const joinedIn = prev && p.start - prev.end < 0.35;
  const joinedOut = next && next.start - p.end < 0.35;
  const fade = 0.15;
  const opacity = Math.min(joinedIn ? 1 : clamp01((t - p.start) / fade), joinedOut ? 1 : clamp01((p.end - t) / fade + 0.0001));
  return (
    <div style={{ position: "absolute", left: 0, right: 0, bottom: Math.round(H * 0.06), display: "flex", justifyContent: "center", opacity }}>
      <div
        style={{
          maxWidth: W * 0.84,
          padding: `${size * 0.22}px ${size * 0.6}px`,
          borderRadius: size * 0.28,
          background: "rgba(22, 24, 28, 0.8)",
          color: "#fbfbf8",
          font: `600 ${size}px/1.3 "Helvetica Neue", Helvetica, Arial, sans-serif`,
          textAlign: "center",
          whiteSpace: "pre-line",
          letterSpacing: "0.005em",
        }}
      >
        {p.text}
      </div>
    </div>
  );
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** One moment of the board, independent of the video clock (also used by the contact sheet). */
export const WhiteboardFrame: React.FC<{ tl: Timeline; t: number; fps: number }> = ({ tl, t, fps }) => {
  const W = tl.width;
  const H = tl.height;
  const cam = cameraAt(tl, t);
  const camPrev = cameraAt(tl, t - 1 / fps);
  const pen = penAt(tl, t, cam, camPrev, 1 / fps);
  const toolScale = Math.sqrt(cam.zoom / 1.35) * (Math.min(W, H) / 1080);
  const pointer = tl.pointers.find((g) => t >= g.t0 && t <= g.t1);
  const pointerAt = pointer ? toScreen(pointer.target, cam, W, H) : null;
  const theme = THEMES[tl.style.theme];
  const Tool = theme.chalk ? Chalk : Marker;
  return (
    <div style={{ position: "relative", width: W, height: H, overflow: "hidden" }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: "block" }}>
        <BoardDefs vignette={theme.vignette} chalk={theme.chalk} />
        <ToolDefs />
        <rect width={W} height={H} fill={theme.board} />
        <g transform={cameraTransform(cam, W, H)}>
          <BoardSurface wear={tl.style.wear} font={tl.style.font} theme={theme} />
          <Ink tl={tl} t={t} chalk={theme.chalk} />
        </g>
        <Glare x={cam.x * cam.zoom} y={cam.y * cam.zoom} W={W} H={H} strength={theme.glare} />
        {pointer && pointerAt ? <Pointer g={pointer} t={t} x={pointerAt[0]} y={pointerAt[1]} scale={toolScale} /> : null}
        {pen.visible ? <Tool x={pen.x} y={pen.y} lift={pen.lift} tilt={pen.tilt} color={pen.color} scale={toolScale} /> : null}
      </svg>
      {tl.captions ? <Captions tl={tl} t={t} /> : null}
    </div>
  );
};

// Seconds in each file; an offset leaves room for the whole span, and longer spans loop.
const SOUNDS = {
  marker: { write: { src: "marker.wav", seconds: 6 }, line: { src: "line.wav", seconds: 4 } },
  chalk: { write: { src: "chalk-write.wav", seconds: 6 }, line: { src: "chalk-line.wav", seconds: 4 } },
};

const MarkerSounds: React.FC<{ tl: Timeline }> = ({ tl }) => {
  const { fps } = useVideoConfig();
  const r = rng(7);
  const set = THEMES[tl.style.theme].chalk ? SOUNDS.chalk : SOUNDS.marker;
  return (
    <>
      {tl.sounds.map((s, i) => {
        const from = Math.round(s.t0 * fps);
        const dur = Math.max(2, Math.round((s.t1 - s.t0) * fps));
        const file = set[s.kind];
        const room = Math.floor(file.seconds * fps) - dur;
        const offset = room > 0 ? Math.floor(r() * room) : 0;
        const gain = 0.45 + r() * 0.15;
        const fade = Math.min(2, dur / 2 - 0.01);
        return (
          <Sequence key={i} from={from} durationInFrames={dur} layout="none">
            <Audio
              src={staticFile(file.src)}
              trimBefore={offset}
              loop={room <= 0}
              loopVolumeCurveBehavior="extend"
              volume={(f) => interpolate(f, [0, fade, dur - fade, dur], [0, gain, gain, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })}
            />
          </Sequence>
        );
      })}
    </>
  );
};

export type WhiteboardProps = { scene: Scene; sound?: boolean };

/** The video: compiles the scene once per tab, then draws the frame for the current time. */
export const Whiteboard: React.FC<WhiteboardProps> = ({ scene, sound = true }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = useMemo(() => compile(scene), [scene]);
  return (
    <AbsoluteFill style={{ backgroundColor: THEMES[tl.style.theme].board }}>
      <WhiteboardFrame tl={tl} t={frame / fps} fps={fps} />
      {sound ? <MarkerSounds tl={tl} /> : null}
    </AbsoluteFill>
  );
};
