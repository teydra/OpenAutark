"""What the app's own recognizer (Parakeet) reads in each sound of a folder (throwaway): read.py <model> <folder> -> name TAB text"""
import glob, os, sys
import numpy as np
import sherpa_onnx, soundfile
from scipy.signal import resample_poly

model, folder = sys.argv[1:3]
part = lambda name: glob.glob(f"{model}/{name}*.onnx")[0]
ear = sherpa_onnx.OfflineRecognizer.from_transducer(encoder=part("encoder"), decoder=part("decoder"), joiner=part("joiner"),
                                                    tokens=f"{model}/tokens.txt", num_threads=4, model_type="nemo_transducer")
for path in sorted(glob.glob(f"{folder}/*.wav") + glob.glob(f"{folder}/*.flac")):
    x, rate = soundfile.read(path, dtype="float32")
    x = x if x.ndim == 1 else x[:, 0]
    x = resample_poly(x, 16000, rate) if rate != 16000 else x
    s = ear.create_stream()
    s.accept_waveform(16000, np.concatenate([np.zeros(4800), x, np.zeros(8000)]).astype(np.float32))
    ear.decode_stream(s)
    print(os.path.basename(path), s.result.text.strip(), sep="\t", flush=True)
