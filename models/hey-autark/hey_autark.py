"""Finds "Hey Autark" in a WAV file. Needs Python 3.9 or newer and numpy.

    python hey_autark.py sound.wav                 where the words were heard, in seconds
    python hey_autark.py sound.wav --limit 0.56    hears more calls, and more by mistake
    python hey_autark.py sound.wav --scores        one number per 20 ms

The WAV file has 16,000 samples a second, 16 bits each.
"""
import argparse
import os
import struct
import wave

import numpy as np

RATE, HOP, WINDOW, BANDS = 16000, 320, 512, 40  # one row of 40 numbers per 320 samples, from the last 512


def load(path):
    """The model file: "HA01", the limit, the width, the steps of the blocks, then the weights as 16-bit numbers with one scale each."""
    data = open(path, "rb").read()
    name, limit, width, blocks = struct.unpack_from("<4sfii", data)
    if name != b"HA01":
        raise SystemExit(f"{path} is not a hey_autark.bin")
    steps = struct.unpack_from(f"<{blocks}i", data, 16)
    at, weights = 16 + 4 * blocks, []
    while at < len(data):
        scale, count = struct.unpack_from("<fi", data, at)
        weights.append(np.frombuffer(data, "<i2", count, at + 8).astype(np.float32) * scale)
        at += 8 + 2 * count
    return limit, width, steps, weights


def features(sound):
    """How loud each of 40 bands (80 to 7,600 Hz) is, against how loud it has been lately."""
    mel = 2595 * np.log10(1 + np.array([80, 7600]) / 700)
    edges = 700 * (10 ** (np.linspace(*mel, BANDS + 2) / 2595) - 1)
    bins = np.arange(WINDOW // 2 + 1) * RATE / WINDOW
    rise = (bins - edges[:-2, None]) / (edges[1:-1] - edges[:-2])[:, None]
    fall = (edges[2:, None] - bins) / (edges[2:] - edges[1:-1])[:, None]
    bands = np.maximum(0, np.minimum(rise, fall))

    hann = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(WINDOW) / WINDOW)
    frames = np.lib.stride_tricks.sliding_window_view(sound, WINDOW)[::HOP]
    loud = np.abs(np.fft.rfft(frames * hann)) ** 2 / (WINDOW / 2) ** 2 @ bands.T
    level, now = np.empty_like(loud), loud[0]
    for i, row in enumerate(loud):
        now = now + 0.04 * (row - now)
        level[i] = now
    rows = np.sqrt(loud / (1e-10 + level) ** 0.98 + 2) - np.sqrt(2)
    return (np.minimum(255, np.round(rows * 48)) / 64).astype(np.float32)


def scores(model, sound):
    """One number from 0 to 1 per row: how likely the words have just ended. It looks back only, never ahead."""
    _, width, steps, weights = model
    weights = iter(weights)
    back = 3 + 4 * sum(steps)  # so far it looks back; before the first row it takes that row for all of them
    rows = features(sound)
    rows = np.concatenate([np.repeat(rows[:1], back, axis=0), rows])

    def past(x, count, step):  # x at (count - 1) * step rows ago, ..., x now
        return [np.concatenate([np.zeros((ago, x.shape[1]), np.float32), x[:len(x) - ago]]) for ago in range((count - 1) * step, -1, -step)]

    kernel, bias = next(weights).reshape(width, BANDS, 3), next(weights)
    x = np.maximum(0, sum(p @ kernel[:, :, i].T for i, p in enumerate(past(rows, 3, 1))) + bias)
    for step in steps:
        kernel, bias = next(weights).reshape(width, 5), next(weights)
        y = np.maximum(0, sum(p * kernel[:, i] for i, p in enumerate(past(x, 5, step))) + bias)
        kernel, bias = next(weights).reshape(width, width), next(weights)
        x = x + np.maximum(0, y @ kernel.T + bias)
    one = 1 / (1 + np.exp(-(x @ next(weights) + next(weights))))[back:]
    return np.convolve(one, np.ones(3) / 3)[:len(one)]  # the mean of the last three


def heard(found, limit):
    """The seconds at which the words were heard; within one second it is the same call."""
    out = []
    for row in np.flatnonzero(found >= limit):
        at = (WINDOW + row * HOP) / RATE
        if not out or at - last > 1:
            out.append(at)
        last = at
    return out


def read(path):
    with wave.open(path, "rb") as file:
        if file.getframerate() != RATE or file.getsampwidth() != 2:
            raise SystemExit(f"{path} needs 16,000 samples a second, 16 bits each: ffmpeg -i {path} -ar 16000 -ac 1 -c:a pcm_s16le new.wav")
        sound = np.frombuffer(file.readframes(file.getnframes()), "<i2").reshape(-1, file.getnchannels()).mean(axis=1) / 32768
    if len(sound) < WINDOW:
        raise SystemExit(f"{path} is too short")
    return sound


if __name__ == "__main__":
    ask = argparse.ArgumentParser(description='Finds "Hey Autark" in a WAV file.')
    ask.add_argument("sound", help="a WAV file: 16,000 samples a second, 16 bits each")
    ask.add_argument("--limit", type=float, help="heard from this score on; the model file's own if left out")
    ask.add_argument("--scores", action="store_true", help="print one score per 20 ms")
    ask.add_argument("--model", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "hey_autark.bin"))
    asked = ask.parse_args()
    model = load(asked.model)
    found = scores(model, read(asked.sound))
    if asked.scores:
        print("\n".join(f"{score:.4f}" for score in found))
    else:
        times = heard(found, model[0] if asked.limit is None else asked.limit)
        print("\n".join(f"Hey Autark at {at:.2f} s" for at in times) or "not heard")
