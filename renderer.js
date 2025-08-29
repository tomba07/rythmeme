const { Essentia, EssentiaWASM } = require("essentia.js");
const ipcRenderer = require("electron").ipcRenderer;
const mic = require("mic");

// Configuration
const SAMPLE_RATE = 22050; // Reduced for CPU optimization
const BUFFER_DURATION = 15; // Increased for less frequent processing
const CHUNK_SIZE = 4096; // Increased for less frequent processing
const CHANNELS = 1;
const STABLE_COUNT = 3; // Consistent readings for adjustment
const VARIANCE_THRESHOLD = 2; // Variance threshold for stable playback rate
const BPM_AVERAGE_COUNT = 5; // Number of BPM readings to average
const BEATS_PER_BAR = 4; // Assuming 4/4 time
const BARS_PER_TOGGLE = 4; // Toggle video every 4 bars
const DEV_BPM_INTERVAL = 20000; // Toggle simulated BPM every 20 seconds
const SIMULATED_BPMS = [120, 128, 140, 160]; // Common BPMs for dev mode
const METRONOME_FREQUENCY = 440; // Hz for metronome click (A4 note)
const METRONOME_DURATION = 0.05; // Seconds for metronome click

// Define multiple videos with their paths and default BPMs
const VIDEOS = [
  { path: "video1.mp4", defaultBpm: 120 },
  { path: "video2.mp4", defaultBpm: 138 },
  { path: "video3.mp4", defaultBpm: 123 },
  { path: "video4.mp4", defaultBpm: 176 },
  { path: "video5.mp4", defaultBpm: 113 },
  { path: "video6.mp4", defaultBpm: 136 },
];

const video = document.getElementById("video");
const status = document.getElementById("status");
const loading = document.getElementById("loading");

let essentia;
let audioBuffer = []; // Buffer for audio frames
let bpmHistory = []; // For averaging
let micInstance;
let micInputStream;
let audioContext; // For metronome in dev mode
let currentVideoIndex = Math.floor(Math.random() * VIDEOS.length); // Start with random video
let toggleTimer;
let metronomeTimer; // For metronome in dev mode
let isVideoLoaded = false; // Track if video has started
let devMode = new URLSearchParams(window.location.search).get("dev") === "true";
let currentSimulatedBpmIndex = 0; // For cycling through SIMULATED_BPMS
let bpmToggleTimer; // For dev mode BPM cycling
let currentSimulatedBpm = SIMULATED_BPMS[currentSimulatedBpmIndex]; // Track current simulated BPM
let videoCache = new Map(); // Cache for preloaded video blobs
let lastKnownBpm = null; // Store last valid BPM for immediate use

async function init() {
  // Preload videos using fetch to cache blobs
  await Promise.all(
    VIDEOS.map(async (vid) => {
      try {
        const response = await fetch(vid.path);
        const blob = await response.blob();
        videoCache.set(vid.path, URL.createObjectURL(blob));
      } catch (err) {
        console.error(`Failed to preload video ${vid.path}:`, err);
      }
    })
  );

  if (devMode) {
    status.textContent = "Dev mode: Simulating BPM...";
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    startMetronome(currentSimulatedBpm); // Start metronome with initial BPM
    simulateBpm();
    return;
  }

  essentia = new Essentia(EssentiaWASM);

  try {
    // Request mic permission via main process
    const granted = await ipcRenderer.invoke("request-mic-permission");
    if (!granted) {
      status.textContent =
        "Microphone access denied. Grant in System Settings > Privacy & Security > Microphone, then restart app.";
      loading.style.display = "none";
      console.error("Microphone access denied");
      return;
    }

    micInstance = mic({
      rate: SAMPLE_RATE.toString(),
      channels: CHANNELS.toString(),
      debug: true,
      exitOnSilence: 0,
      fileType: "raw",
      bitwidth: "32",
      encoding: "floating-point"
    });

    micInputStream = micInstance.getAudioStream();

    micInputStream.on("data", (data) => {
      const inputData = new Float32Array(data.buffer);
      audioBuffer.push(...inputData);

      // Process when buffer is full
      if (audioBuffer.length >= BUFFER_DURATION * SAMPLE_RATE) {
        const audioSlice = new Float32Array(audioBuffer.slice(0, BUFFER_DURATION * SAMPLE_RATE));
        const audioVector = essentia.arrayToVector(audioSlice);

        try {
          const result = essentia.RhythmExtractor2013(audioVector);
          console.log(`Raw BPM from Essentia: ${result.bpm}`);
          const bpm = result.bpm;
          processBpm(bpm);
        } catch (err) {
          console.error("Error in RhythmExtractor2013:", err);
        }

        // Slide buffer
        audioBuffer = audioBuffer.slice(audioBuffer.length / 2);
      }
    });

    micInputStream.on("error", (err) => {
      status.textContent = `Error: ${err.message}`;
      loading.style.display = "none";
      console.error("Audio stream error:", err);
    });

    micInstance.start();
    status.textContent = "Listening... Play music near mic.";
  } catch (err) {
    status.textContent = `Error: ${err.message}`;
    loading.style.display = "none";
    console.error("Initialization error:", err);
  }
}

function playMetronomeClick() {
  if (!devMode || !audioContext) return; // Only play in dev mode
  const oscillator = audioContext.createOscillator();
  const gainNode = audioContext.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(METRONOME_FREQUENCY, audioContext.currentTime);
  gainNode.gain.setValueAtTime(0.5, audioContext.currentTime);
  gainNode.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + METRONOME_DURATION);
  oscillator.connect(gainNode);
  gainNode.connect(audioContext.destination);
  oscillator.start(audioContext.currentTime);
  oscillator.stop(audioContext.currentTime + METRONOME_DURATION);
}

function startMetronome(bpm) {
  if (!devMode) return;
  scheduleMetronome(bpm);
}

function processBpm(bpm) {
  // Filter out unrealistic BPM values
  if (bpm < 60 || bpm > 200 || !Number.isFinite(bpm)) {
    console.warn(`Ignoring BPM: ${bpm} (out of range or non-finite)`);
    return;
  }

  bpmHistory.push(bpm);
  if (bpmHistory.length > BPM_AVERAGE_COUNT) bpmHistory = bpmHistory.slice(-BPM_AVERAGE_COUNT);
  const avgBpm = bpmHistory.reduce((a, b) => a + b, 0) / bpmHistory.length;
  lastKnownBpm = avgBpm; // Store last valid BPM

  const currentDefaultBpm = VIDEOS[currentVideoIndex].defaultBpm || 120;
  status.textContent = `Detected BPM: ${avgBpm.toFixed(2)} (Speed: ${(avgBpm / currentDefaultBpm).toFixed(
    2
  )}x) - Video: ${VIDEOS[currentVideoIndex].path}`;

  console.log(`Processing BPM: ${bpm}, Avg BPM: ${avgBpm}, Default BPM: ${currentDefaultBpm}`);

  // Start video on first valid BPM
  if (bpm > 0 && !isVideoLoaded) {
    loadVideo(currentVideoIndex);
    scheduleVideoToggle(avgBpm);
    isVideoLoaded = true;
  }

  // Adjust playback rate if we have enough data
  if (avgBpm > 0 && Number.isFinite(avgBpm) && Number.isFinite(currentDefaultBpm)) {
    const speedFactor = avgBpm / currentDefaultBpm;
    const clampedSpeed = Number.isFinite(speedFactor) ? Math.max(0.5, Math.min(2, speedFactor)) : 1;
    try {
      video.playbackRate = clampedSpeed;
      console.log(`Set playbackRate to ${clampedSpeed}, actual: ${video.playbackRate}`);
    } catch (err) {
      console.error("Error setting playback rate:", err);
    }
  } else {
    console.warn(`Skipping playback rate update: avgBpm=${avgBpm}, currentDefaultBpm=${currentDefaultBpm}`);
  }
}

function simulateBpm() {
  const bpm = SIMULATED_BPMS[currentSimulatedBpmIndex];
  currentSimulatedBpm = bpm;
  processBpm(bpm);

  // Restart metronome with new BPM
  if (devMode) {
    startMetronome(bpm);
  }

  // Cycle to next BPM
  currentSimulatedBpmIndex = (currentSimulatedBpmIndex + 1) % SIMULATED_BPMS.length;

  // Schedule next BPM simulation
  bpmToggleTimer = setTimeout(simulateBpm, DEV_BPM_INTERVAL);
}

function loadVideo(index) {
  const videoSrc = videoCache.get(VIDEOS[index].path) || VIDEOS[index].path;
  video.src = videoSrc;
  video.style.display = "block"; // Show video
  loading.style.display = "none"; // Hide loading indicator

  // Set initial playback rate immediately using last known BPM
  const avgBpm = lastKnownBpm || VIDEOS[index].defaultBpm || 120;
  const currentDefaultBpm = VIDEOS[index].defaultBpm || 120;
  const speedFactor = avgBpm / currentDefaultBpm;
  const clampedSpeed = Number.isFinite(speedFactor) ? Math.max(0.5, Math.min(2, speedFactor)) : 1;
  try {
    video.playbackRate = clampedSpeed;
    console.log(`Initial playbackRate set to ${clampedSpeed}, actual: ${video.playbackRate}`);
  } catch (err) {
    console.error("Error setting initial playback rate:", err);
  }

  video.play().catch((err) => console.error("Video playback error:", err));
}

function toggleVideo() {
  // Choose a random different video
  let newIndex = currentVideoIndex;
  while (newIndex === currentVideoIndex) {
    newIndex = Math.floor(Math.random() * VIDEOS.length);
  }
  currentVideoIndex = newIndex;
  loadVideo(currentVideoIndex);
  // Reset BPM history for fresh sync
  bpmHistory = [];
  // Set playback rate immediately based on last known BPM or default
  const avgBpm = devMode ? currentSimulatedBpm : lastKnownBpm || VIDEOS[currentVideoIndex].defaultBpm || 120;
  const currentDefaultBpm = VIDEOS[currentVideoIndex].defaultBpm || 120;
  const speedFactor = avgBpm / currentDefaultBpm;
  const clampedSpeed = Number.isFinite(speedFactor) ? Math.max(0.5, Math.min(2, speedFactor)) : 1;
  try {
    video.playbackRate = clampedSpeed;
    console.log(`Video toggled, playbackRate set to ${clampedSpeed}, actual: ${video.playbackRate}`);
  } catch (err) {
    console.error("Error setting playback rate after toggle:", err);
  }
  // Reschedule toggle based on current average or default BPM
  scheduleVideoToggle(avgBpm);
}

function scheduleVideoToggle(bpm) {
  // Clear existing timer to avoid overlaps
  if (toggleTimer) {
    clearTimeout(toggleTimer);
  }
  // Calculate duration of 4 bars (16 beats in 4/4 time) in milliseconds
  const barDurationMs = ((BARS_PER_TOGGLE * BEATS_PER_BAR) / bpm) * 60 * 1000;
  toggleTimer = setTimeout(toggleVideo, Number.isFinite(barDurationMs) ? barDurationMs : 10000); // Fallback to 10s
}

function scheduleMetronome(bpm) {
  if (!devMode) return;
  // Clear existing metronome timer
  if (metronomeTimer) {
    clearTimeout(metronomeTimer);
  }
  // Calculate beat duration in milliseconds
  const beatDurationMs = 60000 / bpm;
  metronomeTimer = setTimeout(
    () => {
      playMetronomeClick();
      scheduleMetronome(bpm); // Reschedule immediately for continuous clicks
    },
    Number.isFinite(beatDurationMs) ? beatDurationMs : 500
  ); // Fallback to 500ms
}

init();

// Cleanup on exit (optional, for app close)
window.addEventListener("beforeunload", () => {
  if (toggleTimer) clearTimeout(toggleTimer);
  if (bpmToggleTimer) clearTimeout(bpmToggleTimer);
  if (metronomeTimer) clearTimeout(metronomeTimer);
  if (audioContext) audioContext.close();
  // Clean up video cache URLs
  videoCache.forEach((url) => URL.revokeObjectURL(url));
  videoCache.clear();
});
