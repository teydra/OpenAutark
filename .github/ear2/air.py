"""Puts the room clips beside this file among the dry clips of a mix, in the form of speak.py. air.py <folder with clips.tsv> <out folder> <times>
"Hey Autark" of one made-up voice in 51 manners, played by a phone and recorded by a notebook across a room. Every fourth of the 68
clips is not here: it belongs to the test. Each clip counts <times> times, so that it comes in many more rooms; how often the training
draws them does not grow with that: they are one voice (Draw in train.py).
"""
import csv, os, sys, wave
import numpy as np

here, out, times = sys.argv[1:]
os.makedirs(out, exist_ok=True)
about, at = [], 0
with open(f"{out}/en-air_room-yes.pcm", "wb") as sound:
    for clip in csv.DictReader(open(f"{here}/clips.tsv", encoding="utf-8"), delimiter="\t"):
        with wave.open(f"{here}/{clip['file']}") as w:
            assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2), clip["file"]
            x = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32)
        end = int(float(clip["end"]) * 16000)
        assert 4000 < end <= len(x), clip["file"]
        x = x[:end + 20800]
        sound.write(np.round(x / np.abs(x).max() * 30000).astype("<i2").tobytes())
        about.append((at, len(x), end, 0))
        at += len(x)
assert len(about) == 51, len(about)
np.save(f"{out}/en-air_room-yes.npy", np.array(about * int(times), np.int64))
print("room clips", len(about), "times", times, "seconds", round(at / 16000, 1), flush=True)
