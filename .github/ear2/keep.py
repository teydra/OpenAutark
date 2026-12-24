# Keeps the still sounds that a net takes for the words, for the app's own voice check (VoiceGate) to be run over them (3.1.43; Voice Builder's 3.1.67 #38).
# python3 -I keep.py <folder of scores> <folder of raw> <out> <limits.tsv>...
# <out>/clips/<kind>-<first sample>.wav: 16 kHz, from 3 s before a net's first sure block to 1 s after its last; what overlaps, of all nets, is one clip.
# <out>/hits.tsv: one line for each block at or above the net's locked limit, so also above 0.9: the gate asks for a voice again with every block.
# "at" is the sample in the clip at the end of that block, "from" the clip's first sample in the recording.
# <out>/limits.tsv: the limits it went by. "today" is the net in the app, which no choice names.
import os, sys, wave
RATE, BEFORE, AFTER = 16000, 3 * 16000, 16000
scores, raw, out, *files = sys.argv[1:]
limits = {"today": {"lit": .66, "locked": .56}}
for path in files:
    for net, name, value in (line.split("\t") for line in open(path) if line.strip()):
        limits.setdefault(net, {})[name] = float(value)
os.makedirs(f"{out}/clips")

hits = {}  # kind -> [(sample, net, score)]
for net in sorted(os.listdir(scores)):
    assert {"lit", "locked"} <= set(limits.get(net, ())), f"no limits for {net}"
    for file in sorted(os.listdir(f"{scores}/{net}")):
        rows = [line.rstrip("\n").split("\t") for line in open(f"{scores}/{net}/{file}")]
        assert rows and rows[-1][1] == "length", f"{net}/{file} has no end"
        hits.setdefault(file[:-4], []).extend((int(at), net, float(score)) for _, at, score in rows[:-1] if float(score) >= limits[net]["locked"])

clips = seconds = 0
with open(f"{out}/hits.tsv", "w") as table:
    print("net", "kind", "clip", "from", "at", "score", sep="\t", file=table)
    for kind, rows in sorted(hits.items()):
        long, spans = os.path.getsize(f"{raw}/{kind}.raw") // 2, []
        for row in sorted(rows):
            assert row[0] <= long, f"{row[1]}/{kind} goes on after its sound"
            first, last = max(0, row[0] - BEFORE), min(long, row[0] + AFTER)
            if spans and first <= spans[-1][1]: spans[-1][1] = max(last, spans[-1][1]); spans[-1][2].append(row)
            else: spans.append([first, last, [row]])
        with open(f"{raw}/{kind}.raw", "rb") as sound:
            for first, last, of in spans:
                name = f"{kind}-{first}.wav"
                sound.seek(2 * first)
                with wave.open(f"{out}/clips/{name}", "wb") as clip:
                    clip.setnchannels(1); clip.setsampwidth(2); clip.setframerate(RATE)
                    clip.writeframes(sound.read(2 * (last - first)))
                for at, net, score in of: print(net, kind, name, first, at - first, f"{score:.4f}", sep="\t", file=table)
                clips, seconds = clips + 1, seconds + (last - first) / RATE
with open(f"{out}/limits.tsv", "w") as table:
    for net in sorted(os.listdir(scores)):
        for name in ("lit", "locked"): print(net, name, limits[net][name], sep="\t", file=table)
print(f"kept {clips} clips, {seconds / 60:.0f} minutes, {seconds * RATE * 2 / 1e6:.0f} MB")
