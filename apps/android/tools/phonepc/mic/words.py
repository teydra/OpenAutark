# The words a speech-to-text model writes out from each recording of a proof, without being told what was said.
# argv: folder with the recordings (.wav, .m4a, or .pcm: 16 kHz mono), its folders too; run with a Python that has faster-whisper, as `python -I`.
import glob
import os
import subprocess
import sys

import numpy
from faster_whisper import WhisperModel

folder = sys.argv[1]
model = WhisperModel('base.en', device='cpu', compute_type='int8')


def sound(path):  # ffmpeg reads the file: the reader inside faster-whisper broke with the PyAV it was installed with
    kind = ['-f', 's16le', '-ar', '16000', '-ac', '1'] if path.endswith('.pcm') else []
    read = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', *kind, '-i', path, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], capture_output=True)
    if read.returncode or not read.stdout:
        raise RuntimeError(read.stderr.decode(errors='replace')[-300:] or 'no sound in it')
    return numpy.frombuffer(read.stdout, numpy.float32)


with open(os.path.join(folder, 'words.txt'), 'w', encoding='utf-8') as out:
    for path in sorted(p for kind in ('wav', 'm4a', 'pcm') for p in glob.glob(os.path.join(folder, '**', '*.' + kind), recursive=True)):
        try:
            heard = sound(path)
            parts, info = model.transcribe(heard, language='en', condition_on_previous_text=False)
            words = ' '.join(f'[{part.start:.0f}-{part.end:.0f} s, no speech {part.no_speech_prob:.2f}]{part.text}' for part in parts) or 'NO WORDS'
            line = f'{len(heard) / 16000:.1f} s, zeros {100 * numpy.mean(heard == 0):.1f}%, rms {numpy.sqrt(numpy.mean(heard ** 2)):.4f}: {words}'
        except Exception as error:  # one broken file must not hide the others
            line = f'NOT READABLE: {error!r}'
        text = f'{os.path.relpath(path, folder)}: {line}'
        print(text, flush=True)
        out.write(text + '\n')
