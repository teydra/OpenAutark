"""Turns dry clips and hours of talk into what the detector hears in a room, as the rows of numbers it learns from.
Owns: rooms, distance, television, music and noise behind a voice, the level of the microphone.
Never: the voices (speak.py), or which source belongs to which part (split.py; this file only follows it).

sounds.py rooms <SLR28 .zip> <out folder>                         rooms-<part>.npy: one second of each room, the direct sound first
sounds.py musan <musan .tar.gz> <out folder>                      music-<part>.pcm and noise-<part>.pcm
sounds.py talk <archive> <out folder> <name> <copies> <hours>     <name>.u8/.npy: rows of the talk; talk-<name>.pcm: some of it as it is
sounds.py mix <dry folder> <sound folder> <part> <name> <copies> <out folder>   the clips of speak.py in rooms, as rows
"""
import glob, io, os, sys, tarfile, zipfile
import numpy as np
from scipy.signal import fftconvolve, resample_poly
from front import RATE, HOP, WINDOW, features
from words import pick
import split

ROWS = 160
CLIP = (ROWS - 1) * HOP + WINDOW
FAR = float(os.environ.get("FAR", 0))  # so many of the clips are heard from across a room with the television on; 0: as before


def loud(x):
    return float(np.sqrt(np.mean(np.square(x, dtype=np.float64))) + 1e-9)


def noise(rng, size):
    """Wind, a fan, a car, knocks and clicks, made up."""
    hertz = np.maximum(np.fft.rfftfreq(size, 1 / RATE), 20)
    out = np.fft.irfft(np.fft.rfft(rng.standard_normal(size)) * hertz ** -rng.uniform(0, 1.2), size)
    kind = rng.integers(3)
    if kind == 0:
        out *= np.interp(np.arange(size), np.linspace(0, size, 12), rng.uniform(0, 1, 12) ** 2)
    if kind == 1:
        top = np.abs(out).max()
        out *= .05
        for at in rng.integers(0, size, rng.integers(2, 15)):
            n = min(size - at, int(rng.integers(40, 1200)))
            out[at:at + n] += rng.standard_normal(n) * np.exp(-np.arange(n) / (n / 5)) * top
    return out.astype(np.float32)


class Place:
    """The rooms and the background of one part (train, choose, final)."""

    def __init__(self, folder, part):
        self.rooms = np.load(f"{folder}/rooms-{part}.npy", mmap_mode="r")
        self.pools = {}
        for kind in ("music", "noise", "talk"):
            found = sorted(glob.glob(f"{folder}/{kind}-{part}*.pcm"))
            self.pools[kind] = [np.memmap(p, "<i2", mode="r") for p in found if os.path.getsize(p) > 4 * CLIP]
            if not self.pools[kind]:
                raise FileNotFoundError(f"no {kind} for {part} in {folder}")

    def some(self, rng, kind, size):
        """A stretch of music, noise or talk that is not a pause, at loudness 1."""
        for _ in range(20):
            pool = pick(rng, self.pools[kind])
            at = int(rng.integers(0, len(pool) - size))
            x = pool[at:at + size].astype(np.float32) / 32768
            if loud(x) > .002:
                break
        return x / loud(x)

    def room(self, rng):
        return self.rooms[rng.integers(len(self.rooms))].astype(np.float32)

    def behind(self, rng, size):
        kind = rng.choice(["television", "music", "talk", "noise", "made", "crowd"], p=[.25, .2, .15, .2, .15, .05])
        if kind == "television":  # a voice and music out of the same box
            x = self.some(rng, "talk", size) + self.some(rng, "music", size) * rng.uniform(0, 1.2)
        elif kind == "crowd":
            x = sum(self.some(rng, "talk", size) * rng.uniform(.3, 1) for _ in range(4))
        elif kind == "made":
            x = noise(rng, size)
        else:
            x = self.some(rng, kind, size)
        if kind != "made" and rng.random() < .6:  # it too stands in a room
            x = fftconvolve(x, self.room(rng))[:size]
        return x / loud(x)


def across(rng, x, place, a, b):
    """Said quietly some metres away: more room than voice, the television nearly as loud, the level close to the microphone's own noise."""
    room = place.room(rng).copy()
    room[:RATE // 400] *= 10 ** (-rng.uniform(0, 12) / 20)  # the direct way is the weak one
    x = fftconvolve(x, room)[:len(x)]
    f = np.fft.rfftfreq(len(x), 1 / RATE)
    curve = np.interp(np.log(f + 30), np.linspace(np.log(30), np.log(8030), 7), rng.uniform(-6, 6, 7)) - np.where(f > 1000, np.log2(np.maximum(f, 1000) / 1000) * rng.uniform(0, 4), 0)
    x = np.fft.irfft(np.fft.rfft(x) * 10 ** (curve / 20), len(x))
    level = loud(x[a:b])
    if rng.random() < .8:
        x = x + place.behind(rng, len(x)) * level * 10 ** (-rng.uniform(0, 14) / 20)
    x = x / level * 10 ** (rng.uniform(-56, -32) / 20)
    x = x + rng.standard_normal(len(x)) * 10 ** (rng.uniform(-90, -62) / 20)
    return np.clip(np.round(x * 32768), -32768, 32767).astype(np.float32) / 32768


def worn(rng, sound, place, said=None, far=.75, back=.85):
    """The same sound as a phone in a room would hear it. said: the stretch whose loudness counts against the background."""
    x, (a, b) = sound, said or (0, len(sound))
    if FAR and rng.random() < FAR:
        return across(rng, x, place, a, b)
    if rng.random() < far:
        x = fftconvolve(x, place.room(rng))[:len(x)]
    f = np.fft.rfftfreq(len(x), 1 / RATE)
    curve = np.interp(np.log(f + 30), np.linspace(np.log(30), np.log(8030), 7), rng.uniform(-8, 8, 7))
    curve = curve + np.where(f < rng.uniform(50, 250), -20, 0) + np.where(f > rng.uniform(3600, 14000), -30, 0)
    x = np.fft.irfft(np.fft.rfft(x) * 10 ** (curve / 20), len(x))
    level = loud(x[a:b])
    if rng.random() < back:
        x = x + place.behind(rng, len(x)) * level * 10 ** (-rng.uniform(2, 32) / 20)
    x = x / level * 10 ** (rng.uniform(-52, -14) / 20)
    x = x + rng.standard_normal(len(x)) * 10 ** (rng.uniform(-90, -66) / 20)
    return np.clip(np.round(x * 32768), -32768, 32767).astype(np.float32) / 32768


class Out:
    """<name>.u8 holds the clips, <name>.npy for each the row where the words end (-1: none) and the speaker."""

    def __init__(self, folder, name):
        os.makedirs(folder, exist_ok=True)
        self.rows, self.about, self.name = open(f"{folder}/{name}.u8", "wb"), [], f"{folder}/{name}.npy"

    def add(self, sound, end, who):
        self.rows.write(features(sound[:CLIP])[:ROWS].tobytes())
        self.about.append((end, who))

    def close(self):
        self.rows.close()
        np.save(self.name, np.array(self.about, np.int32).reshape(-1, 2))


def mix(dry, folder, part, name, copies, out):
    rng, place = np.random.default_rng(sum(map(ord, name + part))), Place(folder, part)
    sound, about = np.memmap(f"{dry}/{name}.pcm", "<i2", mode="r"), np.load(f"{dry}/{name}.npy")
    rows = Out(out, name)
    for _ in range(int(copies)):
        for a, n, end, who in about:
            x = sound[a:a + n].astype(np.float32) / 32768
            full = np.zeros(CLIP, np.float32)
            if end < 0:
                begin = int(rng.integers(0, CLIP // 2))
                x = x[:CLIP - begin]
                full[begin:begin + len(x)] = x
                rows.add(worn(rng, full, place, (begin, begin + len(x))), -1, who)
                continue
            at = int(rng.integers(75, 150)) * HOP
            begin = at - int(end)
            s, e = max(0, begin), min(CLIP, begin + len(x))
            full[s:e] = x[s - begin:e - begin]
            stop = begin - int(rng.uniform(.02, .5) * RATE)
            if stop > 2000 and rng.random() < .4:  # somebody was already talking
                full[:stop] = place.some(rng, "talk", stop) * loud(x) * rng.uniform(.2, 1.1)
            rows.add(worn(rng, full, place, (s, at)), at // HOP, who)
    rows.close()
    print(name, part, len(rows.about), flush=True)


def listen(path):
    """Every recording of an archive (tar with wav, flac, ogg or mp3; parquet of VoxPopuli) as 16 kHz floats."""
    import soundfile

    def sound(data):
        x, rate = soundfile.read(io.BytesIO(data), dtype="float32")
        x = x if x.ndim == 1 else x.mean(1)
        return x if rate == RATE else resample_poly(x, RATE // 50, rate // 50).astype(np.float32)

    if path.endswith(".parquet"):
        import pyarrow.parquet
        for batch in pyarrow.parquet.ParquetFile(path).iter_batches(64, columns=["audio"]):
            for item in batch.column(0).to_pylist():
                yield sound(item["bytes"])
        return
    with tarfile.open(path, "r|*") as tar:
        for item in tar:
            if item.isfile() and item.name.rsplit(".", 1)[-1] in ("wav", "flac", "ogg", "mp3", "opus"):
                yield sound(tar.extractfile(item).read())


def talk(path, out, name, copies, hours):
    """A third of the windows stays as it was recorded, so that a real microphone is not itself a sign of "not the words"."""
    os.makedirs(out, exist_ok=True)
    rng, rows, rest, seconds, pool = np.random.default_rng(sum(map(ord, name))), Out(out, name), np.zeros(0, np.float32), 0, 0
    part = name.split("-")[0]
    place = Place(out, part) if int(copies) > 1 else None
    with open(f"{out}/talk-{name}.pcm", "wb") as keep:
        for x in listen(path):
            if loud(x) < 1e-4:
                continue
            x = x / loud(x) * .05
            seconds += len(x) / RATE
            if pool < RATE * 1500:  # 25 minutes of each archive also stand behind the voices
                keep.write(np.clip(np.round(x * 32768), -32768, 32767).astype("<i2").tobytes())
                pool += len(x)
            rest = np.concatenate([rest, x])
            while len(rest) >= CLIP:
                rows.add(rest[:CLIP] * 10 ** (rng.uniform(-25, 9) / 20), -1, 0)
                for _ in range(int(copies) - 1):
                    rows.add(worn(rng, rest[:CLIP], place), -1, 0)
                rest = rest[CLIP:]
            if seconds > float(hours) * 3600:
                break
    rows.close()
    print(name, "hours", round(seconds / 3600, 2), "clips", len(rows.about), flush=True)


def rooms(path, out):
    import soundfile
    os.makedirs(out, exist_ok=True)
    rng, found = np.random.default_rng(28), dict(train=[], choose=[], final=[])
    with zipfile.ZipFile(path) as z:
        names = [n for n in z.namelist() if n.endswith(".wav") and split.room(n) and "noise" not in os.path.basename(n)]
        made = [n for n in names if "simulated" in n]
        names = [n for n in names if "simulated" not in n] + [made[i] for i in rng.permutation(len(made))[:3000]]
        for n in names:
            x, rate = soundfile.read(io.BytesIO(z.read(n)), dtype="float32", always_2d=True)
            for k in rng.permutation(x.shape[1])[:4]:
                y = x[:, k] if rate == RATE else resample_poly(x[:, k], RATE // 50, rate // 50)
                y = y[int(np.argmax(np.abs(y))):][:RATE]
                y = np.pad(y, (0, RATE - len(y))) / max(1e-9, abs(y[0]))
                found[split.room(n)].append(y.astype(np.float16))
    for part, all_of in found.items():
        np.save(f"{out}/rooms-{part}.npy", np.array(all_of))
        print("rooms", part, len(all_of), flush=True)


def musan(path, out):
    import soundfile
    os.makedirs(out, exist_ok=True)
    files, seconds = {}, {}
    with tarfile.open(path, "r|gz") as tar:
        for item in tar:
            kind = item.name.split("/")[1] if item.name.count("/") > 1 else ""
            if not item.name.endswith(".wav") or kind not in ("music", "noise"):
                continue
            part = split.musan(os.path.basename(item.name))
            key = f"{kind}-{part}"
            x, rate = soundfile.read(io.BytesIO(tar.extractfile(item).read()), dtype="int16")
            if part == "train":
                x = x[:120 * rate]  # many pieces matter more than long ones
            if key not in files:
                files[key] = open(f"{out}/{key}.pcm", "wb")
            files[key].write(x.astype("<i2").tobytes())
            seconds[key] = seconds.get(key, 0) + len(x) / rate
    for f in files.values():
        f.close()
    print("musan hours", {k: round(v / 3600, 2) for k, v in seconds.items()}, flush=True)


if __name__ == "__main__":
    dict(rooms=rooms, musan=musan, talk=talk, mix=mix)[sys.argv[1]](*sys.argv[2:])
