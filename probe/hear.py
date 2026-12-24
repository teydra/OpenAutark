# THROWAWAY: the PC's hearing in the emulator proof: faster-whisper small on the runner's processor. POST a wav, get {text, ms}.
import io, json, sys, time, wave
import numpy as np
from http.server import BaseHTTPRequestHandler, HTTPServer
from faster_whisper import WhisperModel

model = WhisperModel('small', device='cpu', compute_type='int8', cpu_threads=2)


def sound(data):  # read here: the newest av refuses the argument faster-whisper opens files with
    with wave.open(io.BytesIO(data)) as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2), (w.getframerate(), w.getnchannels(), w.getsampwidth())
        return np.frombuffer(w.readframes(w.getnframes()), dtype='<i2').astype(np.float32) / 32768


class Hear(BaseHTTPRequestHandler):
    def do_POST(self):
        wav = self.rfile.read(int(self.headers['Content-Length']))
        if not self.path.startswith('/hear'):
            body = b'{"error":"no reader here"}'
            self.send_response(404); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
            return
        began = time.time()
        parts, _ = model.transcribe(sound(wav), language=self.path.split('lang=')[-1][:2], beam_size=1, condition_on_previous_text=False)
        text = ' '.join(p.text.strip() for p in parts if p.no_speech_prob < 0.8).strip()
        body = json.dumps({'text': text, 'ms': int((time.time() - began) * 1000)}).encode()
        self.send_response(200)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


print('hearing up', flush=True)
HTTPServer(('127.0.0.1', 8126), Hear).serve_forever()
