# Owns: what the engines a phone could carry write for the test sounds, as the same lines the Android probe writes: ms of sound heard,
# kind (part, segment, window), text. Vosk's small models, free and with only the command words, and Whisper tiny and base on a window
# of the last six seconds, looked at once a second. The time an engine itself needs is measured beside it (cost.tsv), not added.
import json, os, sys, time, urllib.request, zipfile
import numpy as np

MODELS = {'de': 'vosk-model-small-de-0.15', 'en': 'vosk-model-small-en-us-0.15', 'es': 'vosk-model-small-es-0.42', 'fr': 'vosk-model-small-fr-0.22',
          'it': 'vosk-model-small-it-0.22', 'pl': 'vosk-model-small-pl-0.22', 'tr': 'vosk-model-small-tr-0.3', 'ru': 'vosk-model-small-ru-0.22'}
SOUNDS = ['normal', 'quiet', 'tv10', 'tv5', 'talk', 'tvonly']

def write(path, lines):
    with open(path, 'w', encoding='utf8') as f:
        for at, kind, text in lines: f.write(f'{at}\t{kind}\t{text}\n')

def vosk(sounds, out, truth, cost):
    from vosk import KaldiRecognizer, Model, SetLogLevel
    SetLogLevel(-1)
    for lang, name in MODELS.items():
        if lang not in truth: continue
        try:
            urllib.request.urlretrieve(f'https://alphacephei.com/vosk/models/{name}.zip', 'm.zip')
            with zipfile.ZipFile('m.zip') as z: z.extractall('vosk')
        except Exception as wrong: print('no model', lang, wrong, flush=True); continue
        size = os.path.getsize('m.zip'); model = Model(f'vosk/{name}')
        words = sorted({m['command'].lower() for m in truth[lang]['marks']})
        app = sorted(set(json.load(open(os.path.join(os.path.dirname(__file__), 'listen.json'), encoding='utf8'))[lang]) | set(words))
        print('memory', lang, open('/proc/self/status').read().split('VmRSS:')[1].split('\n')[0].strip(), flush=True)
        for way in ('vosk', 'voskwords', 'voskapp'):
            for sound in SOUNDS:
                pcm = open(f'{sounds}/{lang}-{sound}.raw', 'rb').read()
                ear = KaldiRecognizer(model, 16000) if way == 'vosk' else KaldiRecognizer(model, 16000, json.dumps((words if way == 'voskwords' else app) + ['[unk]'], ensure_ascii=False))
                lines, last, began = [], '', time.time()
                for i in range(0, len(pcm), 3200):
                    at = (i + 3200) // 32
                    if ear.AcceptWaveform(pcm[i:i + 3200]): lines.append((at, 'segment', json.loads(ear.Result())['text'])); last = ''
                    else:
                        text = json.loads(ear.PartialResult())['partial']
                        if text != last: lines.append((at, 'part', text)); last = text
                lines.append((len(pcm) // 32, 'segment', json.loads(ear.FinalResult())['text']))
                write(f'{out}/{way}-{lang}-{sound}.tsv', lines)
                cost.append(f'{way}\t{lang}\t{sound}\t{(time.time() - began) / (len(pcm) / 32000):.4f}\t{size}')
        print('vosk', lang, 'zip', size, 'unpacked', sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(f'vosk/{name}') for f in fs), 'memory after', open('/proc/self/status').read().split('VmRSS:')[1].split('\n')[0].strip(), 'most', open('/proc/self/status').read().split('VmHWM:')[1].split('\n')[0].strip(), flush=True)
        for f in ('README', 'README.md', 'LICENSE'):
            if os.path.exists(f'vosk/{name}/{f}'): print(f, open(f'vosk/{name}/{f}', encoding='utf8', errors='replace').read()[:1500], flush=True)

def whisper(sounds, out, truth, cost, size):
    from faster_whisper import WhisperModel
    model = WhisperModel(size, device='cpu', compute_type='int8', cpu_threads=4)
    for lang in truth:
        for sound in SOUNDS:
            x = np.fromfile(f'{sounds}/{lang}-{sound}.raw', '<i2').astype(np.float32) / 32768
            lines, began = [], time.time()
            for end in range(16000, len(x) + 1, 16000):
                heard, _ = model.transcribe(x[max(0, end - 96000):end], language=lang, beam_size=1, condition_on_previous_text=False, without_timestamps=True, temperature=0.0)
                lines.append((end // 16, 'window', ' '.join(s.text.strip() for s in heard)))
            write(f'{out}/whisper{size}-{lang}-{sound}.tsv', lines)
            cost.append(f'whisper{size}\t{lang}\t{sound}\t{(time.time() - began) / max(1, len(lines)):.4f}\t0')
        print('whisper', size, lang, flush=True)

sounds, out = sys.argv[1:3]
truth, cost = json.load(open(f'{sounds}/truth.json', encoding='utf8')), []
try:
    for way in sys.argv[3:]:
        if way == 'vosk': vosk(sounds, out, truth, cost)
        else: whisper(sounds, out, truth, cost, way)
finally: open(f'{out}/cost-{"-".join(sys.argv[3:])}.tsv', 'w').write('\n'.join(cost) + '\n')
