"""What a recognizer hears in the seconds the app would send (throwaway, ci/hey-autark-ear-*).

hear.py <out.tsv> <language> <engine> <wav list>...: one line per wav: path TAB text.
engine: "whisper" (faster-whisper small, CPU, int8; a stand-in), or the folder of one of the app's own local models (sherpa-onnx,
built like runtime/voice/local/addon.ts recognizerConfig 'nemo-transducer').
"""
import sys, time, wave
import numpy as np


def sound(path): # read here: the newest av refuses the argument faster-whisper opens files with
    with wave.open(path) as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2)
        return np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768


def hearing(engine, language):
    if engine == "whisper":
        from faster_whisper import WhisperModel
        model = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=4)
        return lambda x: "".join(p.text for p in model.transcribe(x, language=language)[0])
    import sherpa_onnx
    model = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=f"{engine}/encoder.int8.onnx", decoder=f"{engine}/decoder.int8.onnx", joiner=f"{engine}/joiner.int8.onnx",
        tokens=f"{engine}/tokens.txt", num_threads=4, sample_rate=16000, feature_dim=80, model_type="nemo_transducer")

    def hear(x):
        stream = model.create_stream()
        stream.accept_waveform(16000, x)
        model.decode_stream(stream)
        return stream.result.text
    return hear


out, language, engine, lists = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
hear, began, n = hearing(engine, language), time.time(), 0
with open(out, "w", encoding="utf-8") as to:
    for name in lists:
        for path in open(name, encoding="utf-8").read().split("\n"):
            if not path:
                continue
            to.write(path + "\t" + " ".join(hear(sound(path)).split()) + "\n")
            to.flush()
            n += 1
            if n % 200 == 0:
                print(out, n, round(time.time() - began), "s", flush=True)
print(out, n, "sounds", round(time.time() - began), "s", flush=True)
