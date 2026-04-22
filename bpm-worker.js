import { EssentiaWASM } from "./node_modules/essentia.js/dist/essentia-wasm.es.js";
import Essentia from "./node_modules/essentia.js/dist/essentia.js-core.es.js";

let essentia;

function init() {
  try {
    EssentiaWASM.locateFile = (path) => `node_modules/essentia.js/dist/${path}`;
    essentia = new Essentia(EssentiaWASM);
    postMessage({ type: "ready" });
  } catch (error) {
    postMessage({
      type: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

onmessage = (event) => {
  const { type, audioBuffer } = event.data;

  if (type !== "analyze" || !essentia) {
    return;
  }

  const audioSlice = new Float32Array(audioBuffer);
  const audioVector = essentia.arrayToVector(audioSlice);

  try {
    const result = essentia.RhythmExtractor2013(audioVector);
    postMessage({ type: "bpm", bpm: result.bpm });
  } catch (error) {
    postMessage({
      type: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (typeof audioVector.delete === "function") {
      audioVector.delete();
    }
  }
};

init();
