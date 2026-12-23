"""Cuts the known wrong wakes out of the rebuilt sets (throwaway). A set whose length differs from the first measurement stops the job:
its positions would point at other words. cut.py <sets> <positions.tsv> <out>"""
import os, sys, wave
import numpy as np

sets, positions, out = sys.argv[1:4]
os.makedirs(out, exist_ok=True)
rows = [l.rstrip("\n").split("\t") for l in open(positions, encoding="utf-8")]
bad = 0
for name, _, want, _ in (r for r in rows if r[1] == "length"):
    have = os.path.getsize(f"{sets}/{name}.raw") // 2
    print(name, "samples", have, "expected", want, "SAME" if have == int(want) else "DIFFERENT", flush=True)
    bad += have != int(want)
if bad:
    sys.exit(f"{bad} sets differ")
n = 0
for name, number, begin, hit in (r for r in rows if r[1] != "length"):
    x = np.fromfile(f"{sets}/{name}.raw", dtype="<i2", offset=int(begin) * 2, count=16000 * 9 // 2)
    with wave.open(f"{out}/{name}-{number}.wav", "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(x.tobytes())
    n += 1
print("cut", n)