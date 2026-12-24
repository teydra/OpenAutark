# THROWAWAY: read.py <model>: a WAV path a line in, what the recognizer writes for it a line out.
import sys, wave
import numpy as np
import sherpa_onnx

M = sys.argv[1]
ear = sherpa_onnx.OfflineRecognizer.from_transducer(encoder=f'{M}/encoder.int8.onnx', decoder=f'{M}/decoder.int8.onnx', joiner=f'{M}/joiner.int8.onnx',
    tokens=f'{M}/tokens.txt', num_threads=2, sample_rate=16000, feature_dim=80, model_type='nemo_transducer')
sys.stdout.reconfigure(encoding='utf-8')
print('ready', flush=True)
for line in sys.stdin:
    with wave.open(line.strip()) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), '<i2')
    s = ear.create_stream()
    s.accept_waveform(16000, x.astype(np.float32) / 32768)
    ear.decode_stream(s)
    print(' '.join(s.result.text.split()), flush=True)
