const EssentiaModule = window.Essentia;
const EssentiaWasmFactory = window.EssentiaWASM;

const TARGET_SAMPLE_RATE = 44100;
const BUFFER_DURATION = 15;
const BPM_AVERAGE_COUNT = 5;
const BEATS_PER_BAR = 4;
const BARS_PER_TOGGLE = 4;
const DEV_BPM_INTERVAL = 20000;
const SIMULATED_BPMS = [120, 128, 140, 160];
const METRONOME_FREQUENCY = 440;
const METRONOME_DURATION = 0.05;

const VIDEOS = [
  { path: "batmanrobin.mp4", defaultBpm: 122 },
  { path: "bulma.mp4", defaultBpm: 118 },
  { path: "cardance.mp4", defaultBpm: 126 },
  { path: "drake.mp4", defaultBpm: 124 },
  { path: "joker.mp4", defaultBpm: 94 },
  { path: "monkey.mp4", defaultBpm: 140 },
  { path: "peterparker.mp4", defaultBpm: 184 },
  { path: "pingu.mp4", defaultBpm: 106 },
  { path: "pingu2.mp4", defaultBpm: 128 },
  { path: "pingu3.mp4", defaultBpm: 110 },
  { path: "toothless.mp4", defaultBpm: 136 },
  { path: "vader.mp4", defaultBpm: 136 },
  { path: "dogdrum.mp4", defaultBpm: 120 },
  { path: "gandalf.mp4", defaultBpm: 138 },
  { path: "aurafarm.mp4", defaultBpm: 123 },
  { path: "carlton.mp4", defaultBpm: 176 },
  { path: "kid1.mp4", defaultBpm: 113 },
  { path: "kid2.mp4", defaultBpm: 136 },
];

const video = document.getElementById("video");
const status = document.getElementById("status");
const loading = document.getElementById("loading");
const controls = document.getElementById("controls");
const startButton = document.getElementById("startButton");
const helperText = document.getElementById("helperText");

let essentia;
let audioContext;
let mediaStream;
let mediaSource;
let processorNode;
let audioBuffer = [];
let bpmHistory = [];
let currentVideoIndex = Math.floor(Math.random() * VIDEOS.length);
let toggleTimer;
let metronomeTimer;
let isVideoLoaded = false;
let currentSimulatedBpmIndex = 0;
let bpmToggleTimer;
let currentSimulatedBpm = SIMULATED_BPMS[currentSimulatedBpmIndex];
let videoCache = new Map();
let lastKnownBpm = null;

const devMode =
  new URLSearchParams(window.location.search).get("dev") === "true";

async function init() {
  startButton.disabled = true;
  startButton.textContent = "Loading engine...";
  helperText.textContent = devMode
    ? "Dev mode uses simulated BPM values so you can test the flow without microphone input."
    : "Allow microphone access when prompted. Browser audio starts after this button click.";

  try {
    await preloadVideos();
    await initEssentia();

    if (devMode) {
      audioContext = new (window.AudioContext || window.webkitAudioContext)({
        sampleRate: TARGET_SAMPLE_RATE,
      });
      await audioContext.resume();
      enterListeningState("Dev mode: Simulating BPM...");
      startMetronome(currentSimulatedBpm);
      simulateBpm();
      return;
    }

    await startMicrophonePipeline();
    enterListeningState(
      `Listening... Play music near your mic. Audio sample rate: ${audioContext.sampleRate} Hz`,
    );
  } catch (error) {
    console.error("Initialization error:", error);
    status.textContent = `Error: ${error.message}`;
    loading.style.display = "none";
    startButton.disabled = false;
    startButton.textContent = "Try again";
    helperText.textContent =
      "If mic access was blocked, allow it in the browser and retry.";
  }
}

async function preloadVideos() {
  await Promise.all(
    VIDEOS.map(async (vid) => {
      try {
        const response = await fetch(vid.path);
        const blob = await response.blob();
        videoCache.set(vid.path, URL.createObjectURL(blob));
      } catch (error) {
        console.error(`Failed to preload video ${vid.path}:`, error);
      }
    }),
  );
}

async function initEssentia() {
  if (!EssentiaModule || !EssentiaWasmFactory) {
    throw new Error("Essentia.js browser bundles did not load.");
  }

  const wasmModule = await EssentiaWasmFactory();
  essentia = new EssentiaModule(wasmModule);
}

async function startMicrophonePipeline() {
  audioContext = new (window.AudioContext || window.webkitAudioContext)({
    sampleRate: TARGET_SAMPLE_RATE,
  });
  await audioContext.resume();

  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("This browser does not support microphone capture.");
  }

  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });

  mediaSource = audioContext.createMediaStreamSource(mediaStream);
  processorNode = audioContext.createScriptProcessor(4096, 1, 1);
  processorNode.onaudioprocess = (event) => {
    const chunk = event.inputBuffer.getChannelData(0);
    const normalizedChunk =
      audioContext.sampleRate === TARGET_SAMPLE_RATE
        ? new Float32Array(chunk)
        : resampleAudio(chunk, audioContext.sampleRate, TARGET_SAMPLE_RATE);

    appendAudioChunk(normalizedChunk);
  };

  // Keep the processor alive without audibly routing the microphone.
  const silenceGain = audioContext.createGain();
  silenceGain.gain.value = 0;

  mediaSource.connect(processorNode);
  processorNode.connect(silenceGain);
  silenceGain.connect(audioContext.destination);
}

function appendAudioChunk(chunk) {
  for (const sample of chunk) {
    audioBuffer.push(sample);
  }

  const requiredSamples = BUFFER_DURATION * TARGET_SAMPLE_RATE;
  if (audioBuffer.length < requiredSamples) {
    return;
  }

  const audioSlice = new Float32Array(audioBuffer.slice(0, requiredSamples));
  const audioVector = essentia.arrayToVector(audioSlice);

  try {
    const result = essentia.RhythmExtractor2013(audioVector);
    processBpm(result.bpm);
  } catch (error) {
    console.error("Error in RhythmExtractor2013:", error);
  }

  if (typeof audioVector.delete === "function") {
    audioVector.delete();
  }

  audioBuffer = audioBuffer.slice(Math.floor(audioBuffer.length / 2));
}

function resampleAudio(input, inputRate, outputRate) {
  if (inputRate === outputRate) {
    return new Float32Array(input);
  }

  const sampleRatio = inputRate / outputRate;
  const outputLength = Math.max(1, Math.round(input.length / sampleRatio));
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const sourceIndex = i * sampleRatio;
    const lowerIndex = Math.floor(sourceIndex);
    const upperIndex = Math.min(lowerIndex + 1, input.length - 1);
    const blend = sourceIndex - lowerIndex;
    output[i] = input[lowerIndex] * (1 - blend) + input[upperIndex] * blend;
  }

  return output;
}

function enterListeningState(message) {
  controls.style.display = "none";
  loading.style.display = "flex";
  status.textContent = message;
}

function playMetronomeClick() {
  if (!devMode || !audioContext) {
    return;
  }

  const oscillator = audioContext.createOscillator();
  const gainNode = audioContext.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(
    METRONOME_FREQUENCY,
    audioContext.currentTime,
  );
  gainNode.gain.setValueAtTime(0.5, audioContext.currentTime);
  gainNode.gain.exponentialRampToValueAtTime(
    0.001,
    audioContext.currentTime + METRONOME_DURATION,
  );
  oscillator.connect(gainNode);
  gainNode.connect(audioContext.destination);
  oscillator.start(audioContext.currentTime);
  oscillator.stop(audioContext.currentTime + METRONOME_DURATION);
}

function startMetronome(bpm) {
  if (!devMode) {
    return;
  }

  scheduleMetronome(bpm);
}

function processBpm(bpm) {
  if (bpm < 60 || bpm > 200 || !Number.isFinite(bpm)) {
    console.warn(`Ignoring BPM: ${bpm} (out of range or non-finite)`);
    return;
  }

  bpmHistory.push(bpm);
  if (bpmHistory.length > BPM_AVERAGE_COUNT) {
    bpmHistory = bpmHistory.slice(-BPM_AVERAGE_COUNT);
  }

  const avgBpm =
    bpmHistory.reduce((sum, value) => sum + value, 0) / bpmHistory.length;
  lastKnownBpm = avgBpm;

  const currentDefaultBpm = VIDEOS[currentVideoIndex].defaultBpm || 120;
  status.textContent = `Detected BPM: ${avgBpm.toFixed(2)} (Speed: ${(
    avgBpm / currentDefaultBpm
  ).toFixed(2)}x) - Video: ${VIDEOS[currentVideoIndex].path}`;

  if (!isVideoLoaded) {
    loadVideo(currentVideoIndex);
    scheduleVideoToggle(avgBpm);
    isVideoLoaded = true;
  }

  const speedFactor = avgBpm / currentDefaultBpm;
  const clampedSpeed = Number.isFinite(speedFactor)
    ? Math.max(0.5, Math.min(2, speedFactor))
    : 1;

  try {
    video.playbackRate = clampedSpeed;
  } catch (error) {
    console.error("Error setting playback rate:", error);
  }

  loading.style.display = "none";
}

function simulateBpm() {
  const bpm = SIMULATED_BPMS[currentSimulatedBpmIndex];
  currentSimulatedBpm = bpm;
  processBpm(bpm);

  if (devMode) {
    startMetronome(bpm);
  }

  currentSimulatedBpmIndex =
    (currentSimulatedBpmIndex + 1) % SIMULATED_BPMS.length;
  bpmToggleTimer = window.setTimeout(simulateBpm, DEV_BPM_INTERVAL);
}

function loadVideo(index) {
  const videoSrc = videoCache.get(VIDEOS[index].path) || VIDEOS[index].path;
  video.src = videoSrc;
  video.style.display = "block";
  loading.style.display = "none";

  const avgBpm = lastKnownBpm || VIDEOS[index].defaultBpm || 120;
  const currentDefaultBpm = VIDEOS[index].defaultBpm || 120;
  const speedFactor = avgBpm / currentDefaultBpm;
  const clampedSpeed = Number.isFinite(speedFactor)
    ? Math.max(0.5, Math.min(2, speedFactor))
    : 1;

  try {
    video.playbackRate = clampedSpeed;
  } catch (error) {
    console.error("Error setting initial playback rate:", error);
  }

  video.play().catch((error) => console.error("Video playback error:", error));
}

function toggleVideo() {
  let newIndex = currentVideoIndex;
  while (newIndex === currentVideoIndex) {
    newIndex = Math.floor(Math.random() * VIDEOS.length);
  }

  currentVideoIndex = newIndex;
  loadVideo(currentVideoIndex);
  bpmHistory = [];

  const avgBpm = devMode
    ? currentSimulatedBpm
    : lastKnownBpm || VIDEOS[currentVideoIndex].defaultBpm || 120;
  const currentDefaultBpm = VIDEOS[currentVideoIndex].defaultBpm || 120;
  const speedFactor = avgBpm / currentDefaultBpm;
  const clampedSpeed = Number.isFinite(speedFactor)
    ? Math.max(0.5, Math.min(2, speedFactor))
    : 1;

  try {
    video.playbackRate = clampedSpeed;
  } catch (error) {
    console.error("Error setting playback rate after toggle:", error);
  }

  scheduleVideoToggle(avgBpm);
}

function scheduleVideoToggle(bpm) {
  if (toggleTimer) {
    clearTimeout(toggleTimer);
  }

  const barDurationMs = ((BARS_PER_TOGGLE * BEATS_PER_BAR) / bpm) * 60 * 1000;
  toggleTimer = window.setTimeout(
    toggleVideo,
    Number.isFinite(barDurationMs) ? barDurationMs : 10000,
  );
}

function scheduleMetronome(bpm) {
  if (!devMode) {
    return;
  }

  if (metronomeTimer) {
    clearTimeout(metronomeTimer);
  }

  const beatDurationMs = 60000 / bpm;
  metronomeTimer = window.setTimeout(
    () => {
      playMetronomeClick();
      scheduleMetronome(bpm);
    },
    Number.isFinite(beatDurationMs) ? beatDurationMs : 500,
  );
}

function cleanup() {
  if (toggleTimer) {
    clearTimeout(toggleTimer);
  }
  if (bpmToggleTimer) {
    clearTimeout(bpmToggleTimer);
  }
  if (metronomeTimer) {
    clearTimeout(metronomeTimer);
  }

  if (processorNode) {
    processorNode.disconnect();
  }
  if (mediaSource) {
    mediaSource.disconnect();
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
  }
  if (audioContext) {
    audioContext.close();
  }

  videoCache.forEach((url) => URL.revokeObjectURL(url));
  videoCache.clear();
}

startButton.addEventListener("click", () => {
  init();
});

window.addEventListener("beforeunload", cleanup);
