import React, { useMemo } from "react";
import { AbsoluteFill } from "remotion";
import { Scene, compile } from "../engine/timeline";
import { WhiteboardFrame } from "./Whiteboard";

export type SheetProps = { scene: Scene; times: number[]; cols: number; cellWidth: number };

export const LABEL_H = 34;

/** A grid of moments from one scene, each labelled with its time and the action under way. */
export const Sheet: React.FC<SheetProps> = ({ scene, times, cols, cellWidth }) => {
  const tl = useMemo(() => compile(scene), [scene]);
  const scale = cellWidth / tl.width;
  const cellH = Math.round(tl.height * scale);
  return (
    <AbsoluteFill style={{ backgroundColor: "#1b1d21" }}>
      {times.map((t, i) => {
        const beat = [...tl.beats].reverse().find((b) => b.t0 <= t);
        const a = beat ? (scene.actions[beat.index] as { type: string; text?: string; id?: string }) : undefined;
        const what = a ? `actions[${beat!.index}] ${a.type}${a.id ? ` #${a.id}` : ""}${a.text ? ` "${a.text.split("\n")[0].slice(0, 28)}"` : ""}` : "start";
        return (
          <div
            key={i}
            style={{ position: "absolute", left: (i % cols) * cellWidth, top: Math.floor(i / cols) * (cellH + LABEL_H), width: cellWidth, height: cellH + LABEL_H }}
          >
            <div style={{ height: LABEL_H, color: "#e8e8e8", font: "600 17px/34px Menlo, monospace", padding: "0 10px", whiteSpace: "nowrap", overflow: "hidden" }}>
              {t.toFixed(1)} s · {what}
            </div>
            <div style={{ width: cellWidth, height: cellH, overflow: "hidden" }}>
              <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0", width: tl.width, height: tl.height }}>
                <WhiteboardFrame tl={tl} t={t} fps={tl.fps} />
              </div>
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
