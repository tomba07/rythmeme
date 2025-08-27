import essentia.standard as es
import pyaudio
import numpy as np
import time
import sys

# Configuration
SAMPLE_RATE = 44100
BUFFER_DURATION = 10  # Seconds for stable BPM (adjust for responsiveness)
CHUNK_SIZE = 1024
CHANNELS = 1
FORMAT = pyaudio.paFloat32

# Initialize Essentia algorithms
rhythm_extractor = es.RhythmExtractor2013()

# Initialize PyAudio
p = pyaudio.PyAudio()
stream = p.open(format=FORMAT, channels=CHANNELS, rate=SAMPLE_RATE, input=True, frames_per_buffer=CHUNK_SIZE)

print("Listening... Play music near your mic. Press Ctrl+C to stop.")

audio_buffer = np.array([], dtype=np.float32)  # Rolling buffer
bpm_history = []  # For averaging stability

try:
    while True:
        data = stream.read(CHUNK_SIZE)
        chunk = np.frombuffer(data, dtype=np.float32)
        audio_buffer = np.append(audio_buffer, chunk)

        # Process when buffer is full
        if len(audio_buffer) >= BUFFER_DURATION * SAMPLE_RATE:
            # Prepare audio slice (mono float32)
            audio_slice = audio_buffer[:BUFFER_DURATION * SAMPLE_RATE]

            # Extract BPM and confidence
            bpm, _, _, _, _ = rhythm_extractor(audio_slice)

            bpm_history.append(bpm)
            if len(bpm_history) > 5:
                bpm_history = bpm_history[-5:]
            avg_bpm = np.mean(bpm_history)

            print(f"Detected BPM: {avg_bpm:.2f}")

            # Slide buffer
            audio_buffer = audio_buffer[len(audio_buffer) // 2 :]

        time.sleep(0.01)  # Low CPU
except KeyboardInterrupt:
    print("Stopped.")
    stream.stop_stream()
    stream.close()
    p.terminate()
    sys.exit(0)