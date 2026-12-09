// Stands in for the whole of TensorFlow.js when face.mjs is built: face-api needs only the core and the CPU backend.
export * from "@tensorflow/tfjs-core";
import "@tensorflow/tfjs-core/dist/public/chained_ops/register_all_chained_ops.js";
import "@tensorflow/tfjs-backend-cpu/dist/index.js";
import { version_core } from "@tensorflow/tfjs-core";

export const version = { tfjs: version_core };
