"""The numbers the detector sees, for training. WordEar.java computes the same ones on the phone; the two must not drift apart."""
import numpy as np

RATE, HOP, WINDOW, MELS = 16000, 320, 512, 40


def _filters():
    mel = lambda f: 2595 * np.log10(1 + f / 700)
    hertz = 700 * (10 ** (np.linspace(mel(80), mel(7600), MELS + 2) / 2595) - 1)
    bins = np.arange(WINDOW // 2 + 1) * RATE / WINDOW
    rise = (bins[None] - hertz[:-2, None]) / (hertz[1:-1] - hertz[:-2])[:, None]
    fall = (hertz[2:, None] - bins[None]) / (hertz[2:] - hertz[1:-1])[:, None]
    return np.maximum(0, np.minimum(rise, fall)).astype(np.float32)


HANN = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(WINDOW) / WINDOW)).astype(np.float32)
FILTERS = _filters()
SMOOTH, FLOOR = 0.04, 1e-10


def features(sound):
    """One row of 40 bytes per 20 ms of 16 kHz sound (floats, -1 to 1)."""
    count = (len(sound) - WINDOW) // HOP + 1
    frames = np.lib.stride_tricks.sliding_window_view(sound, WINDOW)[::HOP][:count]
    power = np.abs(np.fft.rfft(frames * HANN, axis=1)) ** 2 / (WINDOW / 2) ** 2
    bands = power @ FILTERS.T
    level = np.empty_like(bands)
    now = bands[0]
    for i, row in enumerate(bands):
        now = now + SMOOTH * (row - now)
        level[i] = now
    out = np.sqrt(bands / (FLOOR + level) ** 0.98 + 2) - np.sqrt(2)
    return np.minimum(255, np.round(out * 48)).astype(np.uint8)
