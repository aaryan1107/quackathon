"""Speech to text on this machine. Reads 16 kHz mono 16-bit PCM from stdin and prints one JSON line per stretch of speech.

Silence and music are skipped by a voice detector first, because a speech model that is given no speech may invent some.
Nothing is downloaded here. scripts/speech-install.py does that.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
import sherpa_onnx

spec = json.loads(Path(__file__).with_name("speech-model.json").read_text())
home = Path(sys.argv[1])
RATE = 16000
LONGEST = 24 * RATE  # read at once: long enough for context, short enough to report progress
# The detector cuts at every short pause and clips quiet first words. Read on its own, half a sentence gets a full stop,
# and "not" can end up in the other half. So stretches close together are read as one, with a little room on both sides.
PAUSE = 2 * RATE
ROOM = int(0.4 * RATE)

detector = sherpa_onnx.VadModelConfig()
detector.silero_vad.model = str(home / spec["detector"]["file"])
detector.silero_vad.threshold = 0.5
detector.silero_vad.min_silence_duration = 0.4
detector.silero_vad.min_speech_duration = 0.25
detector.silero_vad.max_speech_duration = LONGEST / RATE
detector.sample_rate = RATE
voice = sherpa_onnx.VoiceActivityDetector(detector, buffer_size_in_seconds=60)
WINDOW = detector.silero_vad.window_size

model = home / spec["recognizer"]["folder"]
recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
    encoder=str(model / "encoder.int8.onnx"),
    decoder=str(model / "decoder.int8.onnx"),
    joiner=str(model / "joiner.int8.onnx"),
    tokens=str(model / "tokens.txt"),
    num_threads=4,
    model_type="nemo_transducer",
)


def hear(samples, offset):
    """The words of one stretch of speech, cut into sentences, each with its time and how sure the model was."""
    stream = recognizer.create_stream()
    stream.accept_waveform(RATE, samples)
    recognizer.decode_stream(stream)
    said = stream.result
    chances = list(said.ys_log_probs)
    sentences, words, sure, start = [], "", [], None
    for n, (token, at) in enumerate(zip(said.tokens, said.timestamps)):
        # A new sentence starts at a new word, so "3.5" and "example.org" stay whole.
        if words and token.startswith((" ", "\u2581")) and words.rstrip()[-1:] in ".?!":
            sentences.append((words, start, at, sure))
            words, sure, start = "", [], None
        start = at if start is None else start
        words += token.replace("\u2581", " ")
        if n < len(chances):
            sure.append(chances[n])
    if words.strip():
        sentences.append((words, start, len(samples) / RATE, sure))
    return [
        {
            "text": text.strip(),
            "start": round(offset + a, 2),
            "end": round(offset + b, 2),
            "sure": round(math.exp(sum(s) / len(s)), 3) if s else 0,
        }
        for text, a, b, s in sentences
    ]


class Listener:
    def __init__(self):
        self.audio = np.zeros(0, dtype=np.float32)  # what was heard since `base`
        self.base = 0
        self.group = None  # first and last sample of the stretch being collected
        self.heard = 0
        self.rest = np.zeros(0, dtype=np.float32)

    def forget(self, before):
        self.audio, self.base = self.audio[before - self.base :], before

    def close(self):
        start = max(self.group[0] - ROOM, self.base)
        end = min(self.group[1] + ROOM, self.base + len(self.audio))
        found = hear(self.audio[start - self.base : end - self.base], start / RATE)
        print(json.dumps({"segments": found, "heard": round(end / RATE, 2)}), flush=True)
        # The next stretch never hears the same words again.
        self.forget(end)
        self.group = None

    def collect(self, last=False):
        while not voice.empty():
            start = voice.front.start
            end = start + len(voice.front.samples)
            voice.pop()
            if self.group and (start - self.group[1] > PAUSE or end - self.group[0] > LONGEST):
                self.close()
            self.group = (self.group[0] if self.group else start, end)
        speaking = voice.is_speech_detected()
        if self.group and (last or (not speaking and self.heard - self.group[1] > PAUSE)):
            self.close()
        elif not self.group and not speaking and len(self.audio) > 2 * PAUSE:
            self.forget(self.base + len(self.audio) - PAUSE)

    def listen(self, sound):
        self.audio = np.concatenate([self.audio, sound])
        self.rest = np.concatenate([self.rest, sound])
        while len(self.rest) >= WINDOW:
            voice.accept_waveform(self.rest[:WINDOW])
            self.rest = self.rest[WINDOW:]
            self.heard += WINDOW
        self.collect()


listener = Listener()
while data := sys.stdin.buffer.read(RATE * 2):  # one second
    listener.listen(np.frombuffer(data[: len(data) // 2 * 2], dtype="<i2").astype(np.float32) / 32768)
voice.flush()
listener.collect(last=True)
print(json.dumps({"done": True, "heard": round((listener.base + len(listener.audio)) / RATE, 2)}), flush=True)
