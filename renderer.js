const { Essentia, EssentiaWASM } = require("essentia.js");
const ipcRenderer = require("electron").ipcRenderer;

// Configuration
const BUFFER_DURATION = 10; // Seconds for BPM update
const DEFAULT_BPM = 120;
const STABLE_COUNT = 3; // Consistent readings for adjustment

const video = document.getElementById("video");
const status = document.getElementById("status");

let essentia;
let audioContext;
let source;
let processor;
let audioBuffer = []; // Buffer for audio frames
let bpmHistory = []; // For averaging

async function init() {
  essentia = new Essentia(EssentiaWASM);
  audioContext = new (window.AudioContext || window.webkitAudioContext)();

  try {
    // Request mic permission via main process
    const granted = await ipcRenderer.invoke("request-mic-permission");
    if (!granted) {
      status.textContent =
        "Microphone access denied. Grant in System Settings > Privacy & Security > Microphone, then restart app.";
      return;
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    source = audioContext.createMediaStreamSource(stream);

    // Use ScriptProcessorNode for real-time processing
    processor = audioContext.createScriptProcessor(1024, 1, 1);
    processor.onaudioprocess = processAudio;

    source.connect(processor);
    processor.connect(audioContext.destination);
    status.textContent = "Listening... Play music near mic.";
  } catch (err) {
    status.textContent = `Error: ${err.message}`;
  }
}

function processAudio(event) {
  const inputData = event.inputBuffer.getChannelData(0);
  audioBuffer.push(...inputData);

  // Debug: Check if audio data is non-zero (log max amplitude)
  const maxAmp = Math.max(...inputData);
  console.log(`Max audio amplitude: ${maxAmp}`); // If always ~0, no audio input

  // Process when buffer is full
  if (audioBuffer.length >= BUFFER_DURATION * audioContext.sampleRate) {
    const audioSlice = new Float32Array(audioBuffer.slice(0, BUFFER_DURATION * audioContext.sampleRate));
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
}

init();
