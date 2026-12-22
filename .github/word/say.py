"""Speaks every candidate at the end of a dictated sentence and on its own (throwaway, ci/hey-autark-word-*).

say.py <hotword folder> <voices folder> <de|en> <seed> <runs> <out folder> <music.raw> [ids, comma separated]
Per candidate `runs` sentences with the word running on, and half as many times the word alone (a person who pauses before it: the app
cuts the take at the pause, so a recognizer gets nothing else). Each is written three times: quiet (close to the mouth), metre (a room, the phone one
metre away, a fan far below the voice), music (the same room, music from elsewhere in it, 5 to 12 dB below the voice at the phone).
clips.tsv: file, candidate, position, condition, voice, sentence.
"""
import os, sys, wave
import numpy as np
import pyroomacoustics as pra
from scipy.signal import resample_poly
from piper import PiperVoice
from piper.config import SynthesisConfig
from words import SAID, SENTENCES, WORDS

hot, folder, language, seed, runs, out, music = sys.argv[1:8]
only = sys.argv[8].split(",") if len(sys.argv) > 8 and sys.argv[8] else [w[0] for w in WORDS]
sys.path.insert(0, hot)
from sounds import DE, EN, RATE, loud, pick

rng = np.random.default_rng(20261222 + int(seed) * 1000 + (language == "en"))
voices = [(name, PiperVoice.load(f"{folder}/{name}/v.onnx")) for name in sorted(os.listdir(folder))]
songs = np.memmap(music, "<i2", mode="r")
names = (DE if language == "de" else EN)["name"]
os.makedirs(out, exist_ok=True)


def phonemes(voice, text):
    got = []
    for part in voice.phonemize(text):
        got += list(part) + [" "]
    while got and got[-1] in " .":
        got.pop()
    return got


def ending(voice, spoken):
    got = []
    for word in spoken.split():
        got += list(pick(rng, names)) if word == "autark" else list(SAID[language][word]) if word in SAID[language] else phonemes(voice, word)
        got.append(" ")
    return got[:-1]


def speak(voice, ids_of):
    people = max(1, voice.config.num_speakers)
    who = int(rng.integers(people))
    how = SynthesisConfig(speaker_id=who if people > 1 else None, length_scale=float(rng.uniform(.8, 1.2)), noise_scale=float(rng.uniform(.3, .7)), noise_w_scale=float(rng.uniform(.3, .8)))
    sound = voice.phoneme_ids_to_audio(voice.phonemes_to_ids(ids_of), how)
    sound = sound[0] if isinstance(sound, tuple) else sound
    rate = round(voice.config.sample_rate * rng.uniform(.88, 1.14) / 50)
    return who, resample_poly(sound, RATE // 50, rate).astype(np.float32)


def song(size):
    while True:
        at = int(rng.integers(0, len(songs) - size))
        x = songs[at:at + size].astype(np.float32) / 32768
        if loud(x) > .01:
            return x


def room():
    size = [rng.uniform(3, 6), rng.uniform(3, 5), rng.uniform(2.3, 2.8)]
    take, bounces = pra.inverse_sabine(float(rng.uniform(.3, .6)), size)
    phone = np.array([rng.uniform(1.2, size[0] - 1.2), rng.uniform(1.2, size[1] - 1.2), .75])
    turn = rng.uniform(0, 2 * np.pi)
    mouth = phone + [.8 * np.cos(turn), .8 * np.sin(turn), .6]  # one metre
    player = np.array([rng.uniform(.3, size[0] - .3), rng.uniform(.3, size[1] - .3), rng.uniform(.5, 1.5)])
    heard = []
    for source in (mouth, player):
        box = pra.ShoeBox(size, fs=RATE, materials=pra.Material(take), max_order=min(bounces, 25))
        box.add_source(source)
        box.add_microphone(phone)
        box.compute_rir()
        heard.append(box.rir[0][0].astype(np.float32))
    return heard


def through(x, rir):
    return np.convolve(x, rir)[:len(x)] if len(x) < 2000 else np.fft.irfft(np.fft.rfft(x, len(x) + len(rir)) * np.fft.rfft(rir, len(x) + len(rir)))[:len(x)].astype(np.float32)


def keep(name, x):
    x = x / loud(x) * 10 ** (rng.uniform(-36, -24) / 20)
    with wave.open(f"{out}/{name}.wav", "wb") as to:
        to.setnchannels(1), to.setsampwidth(2), to.setframerate(RATE)
        to.writeframes(np.clip(np.round(x * 32768), -32768, 32767).astype("<i2").tobytes())


n = 0
with open(f"{out}/clips.tsv", "w", encoding="utf-8") as about:
    for key, spoken, _ in WORDS:
        if key not in only:
            continue
        for run in range(int(runs) + int(runs) // 2):
            on = run < int(runs)
            multi = [v for v in voices if v[1].config.num_speakers > 1]
            name, voice = pick(rng, voices) if rng.random() < .4 or not multi else pick(rng, multi)
            sentence = pick(rng, SENTENCES[language]) if on else ""
            said = phonemes(voice, sentence) + list(pick(rng, [", ", ". ", " "])) if on else []
            who, sound = speak(voice, said + ending(voice, spoken) + ["."])
            full = np.zeros(int(RATE * rng.uniform(.3, .6)) + len(sound) + int(RATE * rng.uniform(.5, 1.0)), np.float32)
            at = int(RATE * .3)
            full[at:at + len(sound)] = sound / loud(sound) * .05
            near, far = room()
            voice_there = through(full, near)
            fan = np.cumsum(rng.standard_normal(len(full)))
            fan = fan - np.convolve(fan, np.ones(801) / 801, "same")
            fan = (fan / loud(fan) * loud(voice_there) * 10 ** (-rng.uniform(18, 30) / 20)).astype(np.float32)
            there = through(song(len(full)), far)
            made = dict(quiet=full + rng.standard_normal(len(full)).astype(np.float32) * 10 ** (-75 / 20), metre=voice_there + fan,
                        music=voice_there + fan + there / loud(there) * loud(voice_there) * 10 ** (-rng.uniform(5, 12) / 20))
            for how, x in made.items():
                clip = f"{n:05d}-{how}"
                keep(clip, x)
                about.write(f"{clip}.wav\t{key}\t{'on' if on else 'alone'}\t{how}\t{name}:{who}\t{sentence}\n")
            n += 1
print(language, n, "utterances", flush=True)
