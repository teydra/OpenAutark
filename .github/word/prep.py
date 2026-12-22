"""Turns downloads into one long 16 kHz sound per set (throwaway, ci/hey-autark-ear-*). Run with python -I: it reads downloads.

prep.py fleurs <out> <set> <files, 0: all> < a tar.gz of wav files
prep.py musan <out> <files, 0: all> < musan.tar.gz      sets music, noise, en-hearings (speech/us-gov, at most 4 hours)
prep.py vox <out> <set> <hours> <a parquet file of VoxPopuli>
<set>.raw is the sound, <set>.tsv one line per file: first sample, name, tag (music: Y/N vocals as MUSAN's own list says).
Every file is brought to the same loudness (RMS 0.05 of full scale), as hotword/sounds.py does.
"""
import io, os, sys, tarfile
import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly

RATE = 16000


def even(x):
    """Floats at RMS 0.05; None for a file that is silent."""
    if x.dtype == np.int16:
        x = x.astype(np.float32) / 32768
    x = x.astype(np.float32)
    level = float(np.sqrt(np.mean(x ** 2)))
    return None if level < 1e-4 else x / level * .05


def pcm(x):
    return np.clip(np.round(x * 32768), -32768, 32767).astype("<i2")


class Set:
    def __init__(self, out, name):
        self.raw, self.at, self.lines, self.tsv = open(f"{out}/{name}.raw", "wb"), 0, [], f"{out}/{name}.tsv"

    def add(self, name, x):
        x = even(x)
        if x is None:
            return
        self.raw.write(pcm(x).tobytes())
        self.lines.append([self.at, name, "-"])
        self.at += len(x)

    def close(self, tags={}):
        self.raw.close()
        with open(self.tsv, "w", encoding="utf-8") as f:
            for at, name, tag in self.lines:
                f.write(f"{at}\t{name}\t{tags.get(name, tag)}\n")
        print(self.tsv, len(self.lines), "files", round(self.at / RATE / 3600, 2), "hours", flush=True)


def wavs():
    """(path, samples or bytes) of everything in the tar on stdin; nothing of it is written to the disk."""
    with tarfile.open(fileobj=sys.stdin.buffer, mode="r|gz") as tar:
        for item in tar:
            if not item.isfile():
                continue
            if item.name.endswith(".wav"):
                rate, x = wavfile.read(io.BytesIO(tar.extractfile(item).read()))
                if rate != RATE or x.ndim != 1:
                    raise ValueError(item.name + ": 16 kHz mono wanted")
                yield item.name, x
            elif item.name.endswith("ANNOTATIONS"):
                yield item.name, tar.extractfile(item).read()


def fleurs(out, name, most):
    s = Set(out, name)
    for path, x in wavs():
        if isinstance(x, bytes):
            continue
        s.add(os.path.basename(path), x)
        if most and len(s.lines) >= most:
            break
    s.close()


def musan(out, most):
    sets, tags, count = {k: Set(out, k) for k in ("music", "noise", "en-hearings")}, {}, 0
    for path, x in wavs():
        parts = path.split("/")
        if isinstance(x, bytes):
            if "music" in parts:
                for line in x.decode("utf-8", "replace").splitlines():
                    words = line.split()
                    if len(words) >= 3 and words[2] in ("Y", "N"):
                        tags[words[0] + ".wav"] = words[2]
            continue
        kind = "music" if "music" in parts else "noise" if "noise" in parts else "en-hearings" if "us-gov" in parts else None
        if kind is None or kind == "en-hearings" and sets[kind].at >= 4 * 3600 * RATE:
            continue
        sets[kind].add(parts[-1], x)
        count += 1
        if most and count >= most:
            break
    for s in sets.values():
        s.close(tags)


def vox(out, name, hours, file):
    import pyarrow.parquet as pq
    import soundfile
    s = Set(out, name)
    for batch in pq.ParquetFile(file).iter_batches(batch_size=16, columns=["audio_id", "audio"]):
        for row in batch.to_pylist():
            x, rate = soundfile.read(io.BytesIO(row["audio"]["bytes"]), dtype="float32")
            if x.ndim != 1:
                x = x.mean(axis=1)
            if rate != RATE:
                x = resample_poly(x, RATE, rate)
            s.add(row["audio_id"], x)
        if s.at >= hours * 3600 * RATE:
            break
    s.close()


if __name__ == "__main__":
    a = sys.argv[1:]
    os.makedirs(a[1], exist_ok=True)
    if a[0] == "fleurs":
        fleurs(a[1], a[2], int(a[3]))
    elif a[0] == "musan":
        musan(a[1], int(a[2]))
    else:
        vox(a[1], a[2], float(a[3]), a[4])
