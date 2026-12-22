"""What faster-whisper (small, CPU, int8) hears in the seconds the app would send (throwaway, ci/hey-autark-ear-*).

hear.py <out.tsv> <language> <wav list>...: one line per wav: path TAB text. A stand-in: the app asks the recognizer the person chose.
"""
import sys, time, wave
import numpy as np
from faster_whisper import WhisperModel


def sound(path): # read here: the newest av refuses the argument faster-whisper opens files with
    with wave.open(path) as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2)
        return np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768


out, language, lists = sys.argv[1], sys.argv[2], sys.argv[3:]
model, began, n = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=4), time.time(), 0
with open(out, "w", encoding="utf-8") as to:
    for name in lists:
        for path in open(name, encoding="utf-8").read().split("\n"):
            if not path:
                continue
            parts, _ = model.transcribe(sound(path), language=language)
            to.write(path + "\t" + " ".join("".join(p.text for p in parts).split()) + "\n")
            to.flush()
            n += 1
            if n % 100 == 0:
                print(out, n, round(time.time() - began), "s", flush=True)
print(out, n, "sounds", round(time.time() - began), "s", flush=True)
