# Owns: the test sounds. Computer voices (Piper) say the sentences of sentences.txt one behind the other; real people reading aloud
# (FLEURS, CC BY 4.0) are the television and the talk without a command. Out, for each language: normal, quiet, tv10, tv5 (the ten
# sentences), talk and tvonly (no command), as raw 16 kHz sound, and truth.json: when each command begins and ends, in ms.
import io, json, os, sys, tarfile, urllib.request
import numpy as np
from scipy.io import wavfile
from scipy.signal import fftconvolve, resample_poly
from piper import PiperVoice, SynthesisConfig

RATE = 16000
VOICES = {'de': 'de/de_DE/thorsten/medium/de_DE-thorsten-medium', 'en': 'en/en_US/lessac/medium/en_US-lessac-medium', 'es': 'es/es_ES/davefx/medium/es_ES-davefx-medium',
          'fr': 'fr/fr_FR/siwis/medium/fr_FR-siwis-medium', 'it': 'it/it_IT/paola/medium/it_IT-paola-medium', 'pl': 'pl/pl_PL/gosia/medium/pl_PL-gosia-medium',
          'tr': 'tr/tr_TR/dfki/medium/tr_TR-dfki-medium', 'ru': 'ru/ru_RU/irina/medium/ru_RU-irina-medium',
          'pt': 'pt/pt_BR/faber/medium/pt_BR-faber-medium', 'nl': 'nl/nl_NL/ronnie/medium/nl_NL-ronnie-medium', 'cs': 'cs/cs_CZ/jirka/medium/cs_CZ-jirka-medium', 'hi': 'hi/hi_IN/pratham/medium/hi_IN-pratham-medium'}
READERS = {'de': 'de_de', 'en': 'en_us', 'es': 'es_419', 'fr': 'fr_fr', 'it': 'it_it', 'pl': 'pl_pl', 'tr': 'tr_tr', 'ru': 'ru_ru', 'pt': 'pt_br', 'nl': 'nl_nl', 'cs': 'cs_cz', 'hi': 'hi_in'}
SAID, QUIET, ROOM = 1500, 150, 15  # RMS of 16-bit samples: near voice, quiet voice, the still room

def get(url, path):
    if not os.path.exists(path): urllib.request.urlretrieve(url, path)
    return path

def rms(x): return float(np.sqrt(np.mean(x ** 2)) or 1)

def say(voice, text):
    parts = [(c.audio_int16_array, c.sample_rate) for c in voice.synthesize(text, SynthesisConfig(noise_scale=0.0, noise_w_scale=0.0))]
    x = resample_poly(np.concatenate([p[0] for p in parts]).astype(float), RATE, parts[0][1])
    loud = np.flatnonzero(np.abs(x) > 0.02 * np.abs(x).max())
    return x[loud[0]:loud[-1] + 1]

def readers(lang, work, seconds):
    """Real people reading, each at the same loudness; and their words."""
    where = f'https://huggingface.co/datasets/google/fleurs/resolve/main/data/{READERS[lang]}'
    rows = [l.split('\t') for l in open(get(f'{where}/dev.tsv', f'{work}/{lang}.tsv'), encoding='utf8')]
    words = {r[1]: r[2] for r in rows}
    out, text, have = [], [], 0
    with tarfile.open(get(f'{where}/audio/dev.tar.gz', f'{work}/{lang}.tgz')) as tar:
        for member in tar:
            if not member.name.endswith('.wav'): continue
            rate, x = wavfile.read(io.BytesIO(tar.extractfile(member).read()))
            x = x.astype(float); x = x / rms(x) * SAID
            out.append(x); text.append(words.get(os.path.basename(member.name), '')); have += len(x) / rate
            if have > seconds: break
    os.remove(f'{work}/{lang}.tgz')
    return out, text

def main(work, out):
    rng = np.random.default_rng(7); truth = {}; lang = None; lines = {}
    for line in open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'sentences.txt'), encoding='utf8'):
        line = line.strip()
        if not line or line.startswith('#'): continue
        if '|' not in line: lang = line; lines[lang] = []; continue
        lines[lang].append([p.strip() for p in line.split('|')])
    echo = rng.normal(0, 1, RATE // 3) * np.exp(-np.arange(RATE // 3) / (RATE * 0.06)); echo[0] = 3
    for lang, rows in lines.items():
        get(f'https://huggingface.co/rhasspy/piper-voices/resolve/main/{VOICES[lang]}.onnx.json', f'{work}/{lang}.onnx.json')
        voice = PiperVoice.load(get(f'https://huggingface.co/rhasspy/piper-voices/resolve/main/{VOICES[lang]}.onnx', f'{work}/{lang}.onnx'))
        near, marks, at = [np.zeros(RATE // 2)], [], RATE // 2
        for kind, before, command, after in rows:
            whole = say(voice, f'{before} {command} {after}.')
            start, end = len(say(voice, before)), len(say(voice, f'{before} {command}'))
            marks.append({'kind': kind, 'command': command, 'from': round((at + start) / 16), 'to': round((at + end) / 16)})
            near += [whole / rms(whole) * SAID, np.zeros(int(RATE * 0.4))]
            at += len(near[-2]) + len(near[-1])
        near = np.concatenate(near + [np.zeros(RATE)])
        clips, text = readers(lang, work, 190 + len(near) / RATE)
        tv = fftconvolve(np.concatenate(clips[::-1])[:len(near)], echo)[:len(near)]; tv = tv / rms(tv) * SAID
        talk, taken = [], 0
        for clip in clips:
            if taken > 180 * RATE: break
            talk.append(clip); taken += len(clip)
        talk = np.concatenate(talk)
        def room(n): return rng.normal(0, ROOM, n)
        sounds = {'normal': near, 'quiet': near * QUIET / SAID, 'tv10': near + tv * 10 ** (-10 / 20), 'tv5': near + tv * 10 ** (-5 / 20),
                  'talk': talk, 'tvonly': tv[:60 * RATE] * 10 ** (-10 / 20)}
        for name, x in sounds.items(): np.clip(x + room(len(x)), -32768, 32767).astype('<i2').tofile(f'{out}/{lang}-{name}.raw')
        truth[lang] = {'marks': marks, 'near_s': len(near) / RATE, 'talk_s': len(talk) / RATE, 'talk_words': ' '.join(text)}
        print(lang, round(len(near) / RATE), 's near', round(len(talk) / RATE), 's talk', flush=True)
    json.dump(truth, open(f'{out}/truth.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)

main(*sys.argv[1:3])
