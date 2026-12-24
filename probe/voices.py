# THROWAWAY: computer voices for the proof, all at one loudness. voices.py <piper voices> <repo wavs> <out>
import glob, os, sys, wave
import numpy as np
from piper import PiperVoice

PIPER, REPO, OUT = sys.argv[1:4]
os.makedirs(OUT, exist_ok=True)

SAY = {
    'hey': ('en', 'Hey.'), 'hey-loud': ('en', 'Hey!'), 'hey-you': ('en', 'Hey you.'), 'hey-wait': ('en', 'Hey, wait a moment.'), 'okay': ('en', 'Okay, thank you.'),
    'weather': ('en', 'The weather is nice today.'), 'de-hey': ('de', 'Hey.'), 'de-hey-du': ('de', 'Hey du.'), 'de-hallo': ('de', 'Hallo zusammen.'),
    'de-hey-was': ('de', 'Hey, was machst du da?'), 'de-genau': ('de', 'Genau, das passt so.'),
}


def write(name, sound, rate):
    if rate != 16000:
        at = np.arange(int(len(sound) * 16000 / rate)) * rate / 16000
        sound = np.interp(at, np.arange(len(sound)), sound)
    sound = sound - sound.mean()
    sound = sound / (np.abs(sound).max() or 1) * 0.4
    quiet = np.zeros(3200)
    with wave.open(f'{OUT}/{name}.wav', 'wb') as out:
        out.setnchannels(1); out.setsampwidth(2); out.setframerate(16000)
        out.writeframes((np.concatenate([quiet, sound, quiet]) * 32767).astype('<i2').tobytes())
    print(name, round(len(sound) / 16000, 2), 's')


def read(path):
    with wave.open(path) as wav:
        return np.frombuffer(wav.readframes(wav.getnframes()), '<i2').astype(float) / 32768, wav.getframerate()


voices = {name: PiperVoice.load(f'{PIPER}/{name}.onnx') for name in ('en', 'de')}
for name, (voice, text) in SAY.items():
    file = f'/tmp/{name}.wav'
    with wave.open(file, 'wb') as out:
        getattr(voices[voice], 'synthesize_wav', voices[voice].synthesize)(text, out)
    write('other-' + name, *read(file))
for file in sorted(glob.glob(REPO + '/*.wav')):
    name = os.path.basename(file)[:-4]
    write(name, *read(file))
