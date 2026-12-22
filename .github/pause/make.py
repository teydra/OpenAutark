"""Takes with a pause in them, in rooms with a fan, music or a television talking (throwaway, ci/hey-autark-pause-*).

make.py <people folder> <de|en> <takes> <music.raw> <out folder>
A take: somebody (FLEURS, read by real people) speaks one metre from the phone, then nothing more for 6 s while the room goes on.
One raw file per take and room; takes.tsv: file, room, first sample of the words, sample where they end.
"""
import os, sys
import numpy as np
import pyroomacoustics as pra

RATE = 16000
people, language, takes, music, out = sys.argv[1:6]
rng = np.random.default_rng(221226 + (language == "en"))
sound = np.fromfile(f"{people}/{language}.raw", "<i2").astype(np.float32) / 32768
starts = [int(line.split("\t")[0]) for line in open(f"{people}/{language}.tsv", encoding="utf-8")] + [len(sound)]
songs = np.memmap(music, "<i2", mode="r")
os.makedirs(out, exist_ok=True)
QUIET = 10 ** (-65 / 20)
BELOW = dict(fan=(20, 12, 6), music=(18, 12, 6), tv=(18, 12, 6))


def loud(x):
    return float(np.sqrt(np.mean(x ** 2)) + 1e-9)


def person(n):
    """One reading without the silence around it."""
    x = sound[starts[n]:starts[n + 1]]
    level = np.sqrt(np.mean(x[:len(x) // 320 * 320].reshape(-1, 320) ** 2, 1))
    on = np.flatnonzero(level > .1 * np.percentile(level, 95))
    return x[on[0] * 320:(on[-1] + 1) * 320]


def anybody():
    return person(int(rng.integers(0, len(starts) - 1)))


def room():
    size = [rng.uniform(3, 6), rng.uniform(3, 5), rng.uniform(2.3, 2.8)]
    take, bounces = pra.inverse_sabine(float(rng.uniform(.3, .6)), size)
    phone = np.array([rng.uniform(1.2, size[0] - 1.2), rng.uniform(1.2, size[1] - 1.2), .75])
    turn = rng.uniform(0, 2 * np.pi)
    mouth = phone + [.8 * np.cos(turn), .8 * np.sin(turn), .6]
    other = np.array([rng.uniform(.3, size[0] - .3), rng.uniform(.3, size[1] - .3), rng.uniform(.5, 1.5)])
    heard = []
    for source in (mouth, other):
        box = pra.ShoeBox(size, fs=RATE, materials=pra.Material(take), max_order=min(bounces, 25))
        box.add_source(source)
        box.add_microphone(phone)
        box.compute_rir()
        heard.append(box.rir[0][0].astype(np.float32))
    return heard


def through(x, rir):
    size = len(x) + len(rir)
    return np.fft.irfft(np.fft.rfft(x, size) * np.fft.rfft(rir, size), size)[:len(x)].astype(np.float32)


with open(f"{out}/takes.tsv", "w", encoding="utf-8") as about:
    for n in range(int(takes)):
        words = anybody()
        at = RATE // 2
        full = np.zeros(at + len(words) + 6 * RATE, np.float32)
        full[at:at + len(words)] = words
        near, far = room()
        voice = through(full, near)
        spoken = loud(voice[at:at + len(words)])
        delay = int(np.argmax(np.abs(near)))
        fan = np.cumsum(rng.standard_normal(len(full)))
        fan = (fan - np.convolve(fan, np.ones(801) / 801, "same")).astype(np.float32)
        while True:
            m = int(rng.integers(0, len(songs) - len(full)))
            song = songs[m:m + len(full)].astype(np.float32) / 32768
            if loud(song) > .01:
                break
        talk = []
        while sum(map(len, talk)) < len(full):
            talk += [anybody(), np.zeros(int(RATE * rng.uniform(.1, .5)), np.float32)]
        beside = dict(fan=fan, music=through(song, far), tv=through(np.concatenate(talk)[:len(full)], far))
        gain = 10 ** (rng.uniform(-36, -20) / 20) / spoken
        hiss = rng.standard_normal(len(full)).astype(np.float32) * QUIET
        rooms = dict(quiet=voice)
        for name, x in beside.items():
            for below in BELOW[name]:
                rooms[f"{name}-{below}"] = voice + x / loud(x) * spoken * 10 ** (-below / 20)
        for name, x in rooms.items():
            file = f"{n:04d}-{name}.raw"
            np.clip(np.round((x * gain + hiss) * 32768), -32768, 32767).astype("<i2").tofile(f"{out}/{file}")
            about.write(f"{file}\t{name}\t{at + delay}\t{at + delay + len(words)}\n")
print(language, takes, "takes", flush=True)
