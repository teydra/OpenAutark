"""What is there and how fast it is, before anything is built on it (throwaway).

probe.py words <splits.tar.gz> <lang>          how many real people say which word in the spoken words corpus
probe.py people <tsv> <tar> <out> <count>      one recording each of so many different people of Common Voice, as 16 kHz wav
probe.py moss|chatterbox <people folder> <out> <lang> <count>    the words in those people's voices, with the time it takes
"""
import collections, csv, glob, io, os, sys, tarfile, time
import numpy as np


def words(path, lang):
    want = ("autark", "autarke", "autarken", "hey", "hei", "firefox", "marvin", "computer", "alexa", "auto", "arthur", "sheila", "hallo", "hello")
    seen = collections.defaultdict(lambda: collections.defaultdict(set))
    count = collections.Counter()
    with tarfile.open(path, "r:gz") as tar:
        for item in tar:
            if not item.name.endswith(".csv"):
                continue
            part = os.path.basename(item.name)
            for i, row in enumerate(csv.reader(io.TextIOWrapper(tar.extractfile(item), "utf-8"))):
                if i and row[1].lower() in want:
                    count[(part, row[1].lower())] += 1
                    seen[part][row[1].lower()].add(row[3])
    for (part, word), n in sorted(count.items()):
        print(lang, part, word, n, "clips", len(seen[part][word]), "people", flush=True)
    for part, by in seen.items():
        if "hey" in by:
            for w in by:
                print(lang, part, "hey and", w, "by the same person:", len(by["hey"] & by[w]))


def pitch(x, rate):
    """The middle pitch of a voice in hertz: the strongest repeat of each loud 40 ms."""
    n, found = int(rate * .04), []
    top = np.sqrt(np.mean(x ** 2))
    for at in range(0, len(x) - 2 * n, n):
        a = x[at:at + 2 * n] - np.mean(x[at:at + 2 * n])
        if np.sqrt(np.mean(a ** 2)) < top:
            continue
        same = np.fft.irfft(np.abs(np.fft.rfft(a, 4 * n)) ** 2)[:2 * n]
        low, high = int(rate / 400), int(rate / 65)
        k = low + int(np.argmax(same[low:high]))
        if same[k] > .4 * same[0]:
            found.append(rate / k)
    return float(np.median(found)) if len(found) > 8 else 0.


def people(tsv, tar, out, count):
    import soundfile
    from scipy.signal import resample_poly
    os.makedirs(out, exist_ok=True)
    csv.field_size_limit(10 ** 7)
    rows = {r["path"]: r for r in csv.DictReader(open(tsv, encoding="utf-8"), delimiter="\t", quoting=csv.QUOTE_NONE)}
    print(len(rows), "recordings", len({r["client_id"] for r in rows.values()}), "people", collections.Counter(r["gender"] for r in rows.values()).most_common(5))
    done, kinds = set(), collections.Counter()
    with open(f"{out}/people.tsv", "w", encoding="utf-8") as about, tarfile.open(tar, "r|") as t:
        for item in t:
            r = rows.get(os.path.basename(item.name))
            if not r or r["client_id"] in done or len(done) >= int(count):
                continue
            x, rate = soundfile.read(io.BytesIO(t.extractfile(item).read()), dtype="float32")
            x = x if x.ndim == 1 else x[:, 0]
            if not 3.5 < len(x) / rate < 11 or np.sqrt(np.mean(x ** 2)) < .005:
                continue
            f = pitch(x, rate)  # most people leave the gender blank, so the voice itself says high or low
            kind = "high" if f > 165 else "low"
            if not 70 < f < 330 or kinds[kind] >= (int(count) + 1) // 2:
                continue
            kinds[kind] += 1
            name = f"p{len(done):04d}"
            done.add(r["client_id"])
            soundfile.write(f"{out}/{name}.wav", resample_poly(x, 24000 // 1000, rate // 1000), 24000)
            about.write("\t".join((name, kind, str(round(f)), r["gender"], r["age"], r["accents"], r["sentence"])) + "\n")
    print("kept", dict(kinds), flush=True)


def moss(folder, out, lang, count):
    import soundfile, torch, torchaudio
    # torchaudio reads and writes only through torchcodec now; these are plain wav files

    def read(path, *_, **__):
        x, rate = soundfile.read(path, dtype="float32", always_2d=True)
        return torch.from_numpy(x.T.copy()), rate
    torchaudio.load = read
    torchaudio.save = lambda path, x, rate, *_, **__: soundfile.write(str(path), x.detach().cpu().float().numpy().T, rate, format="WAV")
    from transformers import AutoModelForCausalLM
    torch.set_num_threads(4)
    model = AutoModelForCausalLM.from_pretrained("OpenMOSS-Team/MOSS-TTS-Nano", trust_remote_code=True)
    model.to(dtype=torch.float32)
    model._set_attention_implementation("sdpa")
    model.eval()

    def say(text, voice, path):
        model.inference(text=text, output_audio_path=path, mode="voice_clone", prompt_text=None, prompt_audio_path=voice,
                        reference_audio_path=None, text_tokenizer_path=None, audio_tokenizer_type="moss-audio-tokenizer-nano",
                        audio_tokenizer_pretrained_name_or_path="OpenMOSS-Team/MOSS-Audio-Tokenizer-Nano", device=torch.device("cpu"),
                        nq=None, max_new_frames=100, do_sample=True)
    run(say, folder, out, count, lang)


def chatterbox(folder, out, lang, count):
    import soundfile, torch
    torch.set_num_threads(4)
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS
    model = ChatterboxMultilingualTTS.from_pretrained(device="cpu")

    def say(text, voice, path):
        wav = model.generate(text, language_id=lang, audio_prompt_path=voice)
        soundfile.write(path, wav.squeeze().numpy(), model.sr)
    run(say, folder, out, count, lang)


def run(say, folder, out, count, lang):
    os.makedirs(out, exist_ok=True)
    tails = dict(de=["Hey Autark.", "Hey Autark, ruf Thomas an.", "Hey Autark!"], en=["Hey Autark.", "Hey Autark, call Thomas.", "Hey Autark!"])[lang]
    for i, voice in enumerate(sorted(glob.glob(f"{folder}/p*.wav"))[:int(count)]):
        for k, text in enumerate(tails):
            began = time.time()
            path = f"{out}/{os.path.basename(voice)[:-4]}-{k}.wav"
            try:
                say(text, voice, path)
                import soundfile
                print(path, text, round(soundfile.info(path).duration, 2), "s of sound in", round(time.time() - began, 1), "s", flush=True)
            except Exception as e:  # a probe goes on
                print(path, "failed", type(e).__name__, str(e)[:300], flush=True)


if __name__ == "__main__":
    globals()[sys.argv[1]](*sys.argv[2:])
