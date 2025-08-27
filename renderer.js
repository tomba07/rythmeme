const { Essentia, EssentiaWASM } = require("essentia.js");
const ipcRenderer = require("electron").ipcRenderer;
const mic = require("mic");

// Configuration
const SAMPLE_RATE = 44100;
const BUFFER_DURATION = 10; // Seconds for BPM update
const CHUNK_SIZE = 1024;
const CHANNELS = 1;
const DEFAULT_BPM = 138;
const STABLE_COUNT = 3; // Consistent readings for adjustment

const video = document.getElementById("video");
const status = document.getElementById("status");

let essentia;
let audioBuffer = []; // Buffer for audio frames
let bpmHistory = []; // For averaging
let micInstance;
let micInputStream;

async function init() {
  essentia = new Essentia(EssentiaWASM);

  try {
    // Request mic permission via main process
    const granted = await ipcRenderer.invoke("request-mic-permission");
    if (!granted) {
      status.textContent =
        "Microphone access denied. Grant in System Settings > Privacy & Security > Microphone, then restart app.";
      return;
    }

    micInstance = mic({
      rate: SAMPLE_RATE.toString(),
      channels: CHANNELS.toString(),
      debug: false,
      exitOnSilence: 0,
      fileType: "raw",
      bitwidth: "32",
      encoding: "floating-point"
    });

    micInputStream = micInstance.getAudioStream();

    micInputStream.on("data", (data) => {
      const inputData = new Float32Array(data.buffer);
      audioBuffer.push(...inputData);

      // Debug: Check if audio data is non-zero
      const maxAmp = Math.max(...inputData);
      console.log(`Max audio amplitude: ${maxAmp}`); // Should show varying values if capturing

      // Process when buffer is full
      if (audioBuffer.length >= BUFFER_DURATION * SAMPLE_RATE) {
        const audioSlice = new Float32Array(audioBuffer.slice(0, BUFFER_DURATION * SAMPLE_RATE));
        const audioVector = essentia.arrayToVector(audioSlice);

        const result = essentia.RhythmExtractor2013(audioVector);
        const bpm = result.bpm;

        bpmHistory.push(bpm);
        if (bpmHistory.length > 5) bpmHistory = bpmHistory.slice(-5);
        const avgBpm = bpmHistory.reduce((a, b) => a + b, 0) / bpmHistory.length;

        status.textContent = `Detected BPM: ${avgBpm.toFixed(2)} (Speed: ${(avgBpm / DEFAULT_BPM).toFixed(2)}x)`;

        // Check stability and adjust video speed
        if (bpmHistory.length >= STABLE_COUNT) {
          const recent = bpmHistory.slice(-STABLE_COUNT);
          const variance = Math.max(...recent) - Math.min(...recent);
          if (variance <= 1) {
            const speedFactor = avgBpm / DEFAULT_BPM;
            video.playbackRate = speedFactor;
          }
        }

        // Slide buffer
        audioBuffer = audioBuffer.slice(audioBuffer.length / 2);
      }
    });

    micInputStream.on("error", (err) => {
      status.textContent = `Error: ${err.message}`;
    });

    micInstance.start();
    status.textContent = "Listening... Play music near mic.";
  } catch (err) {
    status.textContent = `Error: ${err.message}`;
  }
}

init();
