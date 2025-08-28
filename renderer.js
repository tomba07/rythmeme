const { Essentia, EssentiaWASM } = require("essentia.js");
const ipcRenderer = require("electron").ipcRenderer;

// Configuration
const BUFFER_DURATION = 10; // Seconds for BPM update
const STABLE_COUNT = 3; // Consistent readings for adjustment
const TOGGLE_INTERVAL = 30000; // Toggle video every 30 seconds (adjust as needed)
const VARIANCE_THRESHOLD = 2; // Variance threshold for stable playback rate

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
let audioContext;
let source;
let processor;
let audioBuffer = []; // Buffer for audio frames
let bpmHistory = []; // For averaging
let currentVideoIndex = Math.floor(Math.random() * VIDEOS.length); // Start with random video
let toggleTimer;
let isVideoLoaded = false; // Track if video has been loaded

async function init() {
  essentia = new Essentia(EssentiaWASM);
  audioContext = new (window.AudioContext || window.webkitAudioContext)();

  try {
    // Request mic permission via main process
    const granted = await ipcRenderer.invoke("request-mic-permission");
    if (!granted) {
      status.textContent =
        "Microphone access denied. Grant in System Settings > Privacy & Security > Microphone, then restart app.";
      loading.style.display = "none";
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
    loading.style.display = "none";
    console.error("Initialization error:", err);
  }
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
}

function processAudio(event) {
  const inputData = event.inputBuffer.getChannelData(0);
  audioBuffer.push(...inputData);

  // Debug: Check if audio data is non-zero
  const maxAmp = Math.max(...inputData);
  console.log(`Max audio amplitude: ${maxAmp}`); // Should show varying values if capturing

  // Process when buffer is full
  if (audioBuffer.length >= BUFFER_DURATION * audioContext.sampleRate) {
    const audioSlice = new Float32Array(audioBuffer.slice(0, BUFFER_DURATION * audioContext.sampleRate));
    const audioVector = essentia.arrayToVector(audioSlice);

    const result = essentia.RhythmExtractor2013(audioVector);
    const bpm = result.bpm;

    console.log(`Raw BPM detected: ${bpm}`); // Debug raw BPM

    bpmHistory.push(bpm);
    if (bpmHistory.length > 5) bpmHistory = bpmHistory.slice(-5);
    const avgBpm = bpmHistory.reduce((a, b) => a + b, 0) / bpmHistory.length;

    console.log(`Average BPM: ${avgBpm.toFixed(2)}, BPM History: ${bpmHistory}`); // Debug BPM history

    const currentDefaultBpm = VIDEOS[currentVideoIndex].defaultBpm;
    status.textContent = `Detected BPM: ${avgBpm.toFixed(2)} (Speed: ${(avgBpm / currentDefaultBpm).toFixed(
      2
    )}x) - Video: ${VIDEOS[currentVideoIndex].path}`;

    // Load video on first valid BPM detection
    if (bpm > 0 && !isVideoLoaded) {
      console.log("Initial BPM detected, loading video...");
      loadVideo(currentVideoIndex);
      toggleTimer = setInterval(toggleVideo, TOGGLE_INTERVAL); // Start video toggle timer
    }

    // Adjust video speed if stable BPM is detected
    if (bpmHistory.length >= STABLE_COUNT) {
      const recent = bpmHistory.slice(-STABLE_COUNT);
      const variance = Math.max(...recent) - Math.min(...recent);
      console.log(`BPM Variance: ${variance}`); // Debug variance
      if (variance <= VARIANCE_THRESHOLD && avgBpm > 0) {
        const speedFactor = avgBpm / currentDefaultBpm;
        video.playbackRate = speedFactor;
        console.log(`Video playback rate set to: ${speedFactor}`);
      }
    }

    // Slide buffer
    audioBuffer = audioBuffer.slice(audioBuffer.length / 2);
  }
}

init();

// Cleanup on exit (optional, for app close)
window.addEventListener("beforeunload", () => {
  if (toggleTimer) clearInterval(toggleTimer);
});
