import mic from "mic";
import { Essentia, EssentiaWASM } from "essentia.js";

// Configuration
const SAMPLE_RATE = 44100;
const BUFFER_DURATION = 10; // Seconds for stable BPM
const CHUNK_SIZE = 1024;
const CHANNELS = 1;

// Initialize Essentia
const essentia = new Essentia(EssentiaWASM);

console.log("Listening... Play music near your mic. Press Ctrl+C to stop.");

let audioBuffer = new Float32Array(0); // Rolling buffer
let bpmHistory = []; // For averaging

const micInstance = mic({
  rate: SAMPLE_RATE.toString(),
  channels: CHANNELS.toString(),
  debug: false,
  exitOnSilence: 0,
  fileType: "raw",
  bitwidth: "32",
  encoding: "floating-point"
});

const micInputStream = micInstance.getAudioStream();

micInputStream.on("data", (data) => {
  const chunk = new Float32Array(data.buffer);
  audioBuffer = Float32Array.from([...audioBuffer, ...chunk]);

  // Process when buffer is full
  if (audioBuffer.length >= BUFFER_DURATION * SAMPLE_RATE) {
    const audioSlice = audioBuffer.slice(0, BUFFER_DURATION * SAMPLE_RATE);

    // Convert to VectorFloat
    const audioVector = essentia.arrayToVector(audioSlice);

    // Extract BPM
    const result = essentia.RhythmExtractor2013(audioVector);
    const bpm = result.bpm;

    bpmHistory.push(bpm);
    if (bpmHistory.length > 5) {
      bpmHistory = bpmHistory.slice(-5);
    }
    const avgBpm = bpmHistory.reduce((a, b) => a + b, 0) / bpmHistory.length;

    console.log(`Detected BPM: ${avgBpm.toFixed(2)}`);

    // Slide buffer
    audioBuffer = audioBuffer.slice(audioBuffer.length / 2);
  }
});

micInputStream.on("error", (err) => {
  console.error("Error in input stream:", err);
});

micInstance.start();

// Cleanup on exit
process.on("SIGINT", () => {
  micInstance.stop();
  console.log("Stopped.");
  process.exit(0);
});
