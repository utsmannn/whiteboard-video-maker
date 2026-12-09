import React from "react";
import { CalculateMetadataFunction, Composition } from "remotion";
import example from "../../examples/ai-agent.json";
import { Scene, compile } from "../engine/timeline";
import { Picture, PictureProps } from "./Picture";
import { LABEL_H, Sheet, SheetProps } from "./Sheet";
import { Specimen } from "./Specimen";
import { Whiteboard, WhiteboardProps } from "./Whiteboard";

const even = (n: number) => Math.ceil(n / 2) * 2;

// The scene arrives as input props (the CLI passes it after the gate has passed it).
const videoMeta: CalculateMetadataFunction<WhiteboardProps> = ({ props }) => {
  const tl = compile(props.scene);
  return { durationInFrames: Math.max(1, Math.ceil(tl.duration * tl.fps)), fps: tl.fps, width: tl.width, height: tl.height };
};

const sheetMeta: CalculateMetadataFunction<SheetProps> = ({ props }) => {
  const tl = compile(props.scene);
  const rows = Math.ceil(props.times.length / props.cols);
  const cellH = Math.round((tl.height * props.cellWidth) / tl.width);
  return { durationInFrames: 1, fps: tl.fps, width: even(props.cols * props.cellWidth), height: even(rows * (cellH + LABEL_H)) };
};

const pictureMeta: CalculateMetadataFunction<PictureProps> = ({ props }) => ({ durationInFrames: 1, fps: 30, width: props.width, height: props.height });

const scene = example as unknown as Scene;

export const Root: React.FC = () => (
  <>
    <Composition id="Whiteboard" component={Whiteboard} calculateMetadata={videoMeta} defaultProps={{ scene, sound: true }} durationInFrames={1} fps={30} width={1920} height={1080} />
    <Composition id="Sheet" component={Sheet} calculateMetadata={sheetMeta} defaultProps={{ scene, times: [2, 10, 20, 30, 40, 46], cols: 3, cellWidth: 640 }} durationInFrames={1} fps={30} width={1920} height={1080} />
    <Composition id="Picture" component={Picture} calculateMetadata={pictureMeta} defaultProps={{ src: "", width: 480, height: 480 }} durationInFrames={1} fps={30} width={480} height={480} />
    <Composition id="Fonts" component={Specimen} durationInFrames={1} fps={30} width={1920} height={1080} />
  </>
);
