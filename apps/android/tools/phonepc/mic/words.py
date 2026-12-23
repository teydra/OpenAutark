# The words a speech-to-text model writes out from each recording of a proof, without being told what was said.
# argv: folder with the recordings; run with a Python that has faster-whisper, as `python -I`.
import glob
import os
import sys

from faster_whisper import WhisperModel

folder = sys.argv[1]
model = WhisperModel('base.en', device='cpu', compute_type='int8')
with open(os.path.join(folder, 'words.txt'), 'w', encoding='utf-8') as out:
    for path in sorted(glob.glob(os.path.join(folder, '*.wav')) + glob.glob(os.path.join(folder, '*.m4a'))):
        try:
            parts, info = model.transcribe(path, language='en', condition_on_previous_text=False)
            line = ' '.join(f'[{part.start:.0f}-{part.end:.0f} s, no speech {part.no_speech_prob:.2f}]{part.text}' for part in parts) or 'NO WORDS'
        except Exception as error:  # one broken file must not hide the others
            line = f'NOT READABLE: {error!r}'
        text = f'{os.path.basename(path)}: {line}'
        print(text, flush=True)
        out.write(text + '\n')
