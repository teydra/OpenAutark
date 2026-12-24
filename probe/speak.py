# THROWAWAY: speak.py <piper voices> <out>: "Hey Autark" alone and with a request, in German and English computer voices, 16 kHz mono.
import os, sys, wave
import numpy as np
from piper import PiperVoice, SynthesisConfig

FROM, OUT = sys.argv[1:3]
os.makedirs(OUT, exist_ok=True)
SAY = {'de': ('Hey Autark.', 'Hey Autark, ruf Thomas an.', 'Hey Autark, schreib auf: Die grünen Kisten müssen am Freitag im Büro sein.'),
       'en': ('Hey Autark.', 'Hey Autark, call Thomas.', 'Hey Autark, make a note: the green boxes must be at the office on Friday.')}
# speakers the wake net was not trained with, where the voice has some (hotword/split.py: old, choose)
WHO = {'kerstin': ('de', [None]), 'thorsten': ('de', [None]), 'ramona': ('de', [None]), 'eva': ('de', [None]),
       'vctk': ('en', [99, 101, 103, 105, 107]), 'libritts': ('en', [805, 820, 840, 860, 880, 900])}
for name, (lang, people) in WHO.items():
    voice = PiperVoice.load(f'{FROM}/{name}.onnx')
    for who in people:
        for k, text in enumerate(SAY[lang]):
            with wave.open('/tmp/one.wav', 'wb') as to:
                voice.synthesize_wav(text, to, syn_config=SynthesisConfig(speaker_id=who))
            with wave.open('/tmp/one.wav') as w:
                x, rate = np.frombuffer(w.readframes(w.getnframes()), '<i2').astype(float), w.getframerate()
            file = f'{OUT}/{lang}-{name}-{who or 0}-{k}.wav'
            with wave.open(file, 'wb') as to:  # Noise.wav brings it to 16 kHz with a proper filter
                to.setnchannels(1); to.setsampwidth(2); to.setframerate(rate)
                to.writeframes(np.clip(x, -32768, 32767).astype('<i2').tobytes())
            print(os.path.basename(file), round(len(x) / rate, 2), 's', flush=True)
