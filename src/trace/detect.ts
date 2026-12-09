// Finds faces and their 68 landmarks with face-api's two small models on tfjs's plain-JS CPU
// backend: no GPU, no native module. Built on its own into scripts/face.mjs, loaded only by trace.
import * as tf from "@tensorflow/tfjs-core";
import * as faceapi from "@vladmandic/face-api/dist/face-api.esm-nobundle.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Pt } from "./trace";

export type Face = { score: number; pts: Pt[] };

async function load() {
  // Production mode also skips the "install tfjs-node" advert on first use.
  tf.enableProdMode();
  await tf.setBackend("cpu");
  await tf.ready();
  const nets = [
    [faceapi.nets.tinyFaceDetector, "tiny_face_detector_model"],
    [faceapi.nets.faceLandmark68Net, "face_landmark_68_model"],
  ] as const;
  for (const [net, name] of nets) {
    if (net.isLoaded) continue;
    const at = (f: string) => fileURLToPath(new URL(`./face-models/${f}`, import.meta.url));
    const manifest = JSON.parse(readFileSync(at(`${name}-weights_manifest.json`), "utf8"));
    const bin = readFileSync(at(`${name}.bin`));
    // face-api types its own copy of the tfjs declarations; at run time both are tfjs-core.
    net.loadFromWeightMap(tf.io.decodeWeights(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), manifest[0].weights) as never);
  }
}

/** Faces in an RGB picture (3 bytes a pixel), most confident first. */
export async function detectFaces(rgb: Uint8Array, w: number, h: number): Promise<Face[]> {
  await load();
  const img = tf.tensor3d(rgb, [h, w, 3], "int32");
  try {
    const found = await faceapi.detectAllFaces(img as never, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.45 })).withFaceLandmarks();
    return found
      .map((r) => ({ score: r.detection.score, pts: r.landmarks.positions.map((p): Pt => [p.x, p.y]) }))
      .sort((a, b) => b.score - a.score);
  } finally {
    img.dispose();
  }
}
