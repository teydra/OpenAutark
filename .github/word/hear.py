"""What the recognizers write (throwaway, ci/hey-autark-word-*).

hear.py clips <engine> <language> <folder with clips.tsv> <out.tsv>       the lines of clips.tsv, each with the text behind it
hear.py long <engine> <language> <set.raw> <out.tsv> <seconds> <hours>    speech without the word, in pieces: second TAB text
engine: whisper:<name> (faster-whisper) or parakeet|fastconformer|canary, the app's own local models, under $W/<engine>.
"""
import os, sys, time, wave
import numpy as np


def sound(path):
    with wave.open(path) as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768


def hearing(engine, language):
    if engine.startswith("whisper:"):
        from faster_whisper import WhisperModel
        model = WhisperModel(engine.split(":")[1], device="cpu", compute_type="int8", cpu_threads=4)
        return lambda x: "".join(p.text for p in model.transcribe(x, language=language, beam_size=1, condition_on_previous_text=False)[0])
    import sherpa_onnx
    at = os.environ["W"] + "/" + engine
    if engine == "canary":
        model = sherpa_onnx.OfflineRecognizer.from_nemo_canary(encoder=f"{at}/encoder.int8.onnx", decoder=f"{at}/decoder.int8.onnx",
                                                               tokens=f"{at}/tokens.txt", src_lang=language, tgt_lang=language, num_threads=4)
    else:
        model = sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=f"{at}/encoder.int8.onnx", decoder=f"{at}/decoder.int8.onnx", joiner=f"{at}/joiner.int8.onnx",
            tokens=f"{at}/tokens.txt", num_threads=4, sample_rate=16000, feature_dim=80, model_type="nemo_transducer")

    def hear(x):
        stream = model.create_stream()
        stream.accept_waveform(16000, x)
        model.decode_stream(stream)
        return stream.result.text
    return hear


kind, engine, language, source, out = sys.argv[1:6]
hear, began, n = hearing(engine, language), time.time(), 0
with open(out, "w", encoding="utf-8") as to:
    if kind == "clips":
        for line in open(source + "/clips.tsv", encoding="utf-8"):
            line = line.rstrip("\n")
            to.write(line + "\t" + engine + "\t" + " ".join(hear(sound(source + "/" + line.split("\t")[0])).split()) + "\n")
            n += 1
    else:
        step, most = int(float(sys.argv[6]) * 16000), int(float(sys.argv[7]) * 3600 * 16000)
        pcm = np.memmap(source, "<i2", mode="r")
        for at in range(0, min(len(pcm), most) - step // 2, step):
            to.write(f"{at // 16000}\t" + " ".join(hear(pcm[at:at + step].astype(np.float32) / 32768).split()) + "\n")
            n += 1
print(engine, language, n, "sounds", round(time.time() - began), "s", flush=True)
