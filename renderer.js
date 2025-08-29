const { Essentia, EssentiaWASM } = require("essentia.js");
const ipcRenderer = require("electron").ipcRenderer;
const mic = require("mic");

// Configuration
const SAMPLE_RATE = 44100;
const BUFFER_DURATION = 10; // Seconds for BPM update
const CHUNK_SIZE = 1024;
const CHANNELS = 1;
const STABLE_COUNT = 3; // Consistent readings for adjustment
const VARIANCE_THRESHOLD = 5; // Variance threshold for stable playback rate
const BPM_AVERAGE_COUNT = 3; // Number of BPM readings to average
const BEATS_PER_BAR = 4; // Assuming 4/4 time
const BARS_PER_TOGGLE = 4; // Toggle video after 2 bars
const DEV_BPM_INTERVAL = 20000; // Toggle simulated BPM every 20 seconds
const SIMULATED_BPMS = [120, 128, 140, 160]; // Common BPMs for dev mode

// Define multiple videos with their paths and default BPMs
const VIDEOS = [
  { path: "video1.mp4", defaultBpm: 120 }, // Replace with actual path and BPM
  { path: "video2.mp4", defaultBpm: 138 }, // Example BPMs
  { path: "video3.mp4", defaultBpm: 123 }
];

const video = document.getElementById("video");
const status = document.getElementById("status");
const loading = document.getElementById("loading");

let essentia;
let audioBuffer = []; // Buffer for audio frames
let bpmHistory = []; // For averaging
let micInstance;
let micInputStream;
let currentVideoIndex = Math.floor(Math.random() * VIDEOS.length); // Start with random video
let toggleTimer;
let isVideoLoaded = false; // Track if video has started
let devMode = new URLSearchParams(window.location.search).get("dev") === "true";
let currentSimulatedBpmIndex = 0; // For cycling through SIMULATED_BPMS
let bpmToggleTimer; // For dev mode BPM cycling

async function init() {
  if (devMode) {
    console.log("Running in development mode with simulated BPMs");
    status.textContent = "Dev mode: Simulating BPM...";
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

        console.log(`Raw BPM detected: ${bpm}`); // Debug raw BPM
        processBpm(bpm);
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

function processBpm(bpm) {
  bpmHistory.push(bpm);
  if (bpmHistory.length > BPM_AVERAGE_COUNT) bpmHistory = bpmHistory.slice(-BPM_AVERAGE_COUNT);
  const avgBpm = bpmHistory.reduce((a, b) => a + b, 0) / bpmHistory.length;

  console.log(`Average BPM: ${avgBpm.toFixed(2)}, BPM History: ${bpmHistory}`); // Debug BPM history

  const currentDefaultBpm = VIDEOS[currentVideoIndex].defaultBpm;
  status.textContent = `Detected BPM: ${avgBpm.toFixed(2)} (Speed: ${(avgBpm / currentDefaultBpm).toFixed(
    2
  )}x) - Video: ${VIDEOS[currentVideoIndex].path}`;

  // Start video on first valid BPM
  if (bpm > 0 && !isVideoLoaded) {
    console.log("Initial BPM detected, starting video...");
    loadVideo(currentVideoIndex);
    scheduleVideoToggle(avgBpm); // Schedule first toggle
  }

  // Adjust playback rate
  if (bpmHistory.length >= STABLE_COUNT) {
    const recent = bpmHistory.slice(-STABLE_COUNT);
    const variance = Math.max(...recent) - Math.min(...recent);
    console.log(`BPM Variance: ${variance}`); // Debug variance
    if (variance <= VARIANCE_THRESHOLD && avgBpm > 0) {
      const speedFactor = avgBpm / currentDefaultBpm;
      video.playbackRate = speedFactor;
      console.log(`Stable BPM detected, video playback rate set to: ${speedFactor}`);
    } else if (avgBpm > 0) {
      // Fallback: Use latest BPM if variance is slightly high
      const speedFactor = avgBpm / currentDefaultBpm;
      video.playbackRate = speedFactor;
      console.log(
        `Using latest BPM (variance ${variance} > ${VARIANCE_THRESHOLD}), video playback rate set to: ${speedFactor}`
      );
    }

    // Schedule next video toggle based on current BPM
    if (isVideoLoaded) {
      scheduleVideoToggle(avgBpm);
    }
  }
}

function simulateBpm() {
  const bpm = SIMULATED_BPMS[currentSimulatedBpmIndex];
  console.log(`Simulating BPM: ${bpm}`);
  processBpm(bpm);

  // Cycle to next BPM
  currentSimulatedBpmIndex = (currentSimulatedBpmIndex + 1) % SIMULATED_BPMS.length;

  // Schedule next BPM simulation
  bpmToggleTimer = setTimeout(simulateBpm, DEV_BPM_INTERVAL);
}

function loadVideo(index) {
  const videoSrc = VIDEOS[index].path;
  video.src = videoSrc;
  video.load();
  video.style.display = "block"; // Show video
  loading.style.display = "none"; // Hide loading indicator
  video.play().catch((err) => console.error("Video playback error:", err)); // Autoplay with error handling
  isVideoLoaded = true;
  console.log(`Loaded video: ${videoSrc} (Default BPM: ${VIDEOS[index].defaultBpm})`);
}

function toggleVideo() {
  // Choose a random different video
  let newIndex = currentVideoIndex;
  while (newIndex === currentVideoIndex) {
    newIndex = Math.floor(Math.random() * VIDEOS.length);
  }
  currentVideoIndex = newIndex;
  loadVideo(currentVideoIndex);
  // Reset BPM history on toggle for fresh sync
  bpmHistory = [];
  video.playbackRate = 1; // Reset speed initially
  // Reschedule toggle based on current average BPM
  const avgBpm =
    bpmHistory.length > 0
      ? bpmHistory.reduce((a, b) => a + b, 0) / bpmHistory.length
      : SIMULATED_BPMS[currentSimulatedBpmIndex];
  scheduleVideoToggle(avgBpm);
}

function scheduleVideoToggle(bpm) {
  // Clear existing timer to avoid overlaps
  if (toggleTimer) {
    clearTimeout(toggleTimer);
  }
  // Calculate duration of 2 bars (8 beats in 4/4 time) in milliseconds
  const barDurationMs = ((BARS_PER_TOGGLE * BEATS_PER_BAR) / bpm) * 60 * 1000;
  console.log(`Scheduling video toggle in ${barDurationMs.toFixed(2)}ms for BPM: ${bpm}`);
  toggleTimer = setTimeout(toggleVideo, barDurationMs);
}

init();

// Cleanup on exit (optional, for app close)
window.addEventListener("beforeunload", () => {
  if (toggleTimer) clearTimeout(toggleTimer);
  if (bpmToggleTimer) clearTimeout(bpmToggleTimer);
});
