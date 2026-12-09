import React from "react";
import { AbsoluteFill, Img } from "remotion";

export type PictureProps = { src: string; width: number; height: number };

/** An image on white, for `whiteboard trace` to read back as pixels. */
export const Picture: React.FC<PictureProps> = ({ src }) => (
  <AbsoluteFill style={{ background: "white" }}>
    <Img src={src} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
  </AbsoluteFill>
);
