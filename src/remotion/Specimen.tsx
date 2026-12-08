import React from "react";
import { AbsoluteFill } from "remotion";
import { FONTS, layoutText } from "../engine/font";
import { toPath } from "../engine/geometry";

export const Specimen: React.FC = () => (
  <AbsoluteFill style={{ background: "#f5f5f1" }}>
    <svg width={1920} height={1080}>
      {Object.keys(FONTS).map((f, i) => {
        const lay = layoutText(`${f}: AI Agent, kerjanya gimana?`, { x: 30 + (i % 2) * 960, y: 60 + Math.floor(i / 2) * 115, size: 26, align: "left", font: f, seed: 3 });
        return lay.strokes.map((s, k) => <path key={f + k} d={toPath(s)} stroke="#1f4fb4" strokeWidth={2.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />);
      })}
    </svg>
  </AbsoluteFill>
);
