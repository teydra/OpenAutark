"""Speaks every person's voice into their microphone and records, on one clock, what went in and what each one hears:
    sound.py <work folder> <folder for the recordings> a b
mic-<person>.wav, heard-<person>.wav, and sound.json with the moment each recording begins (seconds since 1970)."""
import json
import os
import subprocess
import sys
import threading
import time
import wave

work, folder, people = sys.argv[1], sys.argv[2], sys.argv[3:]
RATE, TAIL = 48000, 4
with open(os.path.join(work, 'turns.json'), encoding='utf-8') as file:
    SECONDS = json.load(file)['seconds']
begins = {}


def server(person):
    return {**os.environ, 'PULSE_SERVER': f'unix:{work}/sound-{person}/native'}


def record(name, person, source, until):
    """The first sample's moment is the earliest any piece allows: a piece can only arrive late, never early."""
    ear = subprocess.Popen(['parec', '-d', source, '--format=s16le', f'--rate={RATE}', '--channels=1', '--latency-msec=20', '--process-time-msec=10'],
                           env=server(person), stdout=subprocess.PIPE)
    got, begin, pieces = 0, None, []
    while time.time() < until:
        piece = os.read(ear.stdout.fileno(), 65536)
        now = time.time()
        if not piece:
            break
        pieces.append(piece)
        got += len(piece)
        first = now - got / 2 / RATE
        begin = first if begin is None else min(begin, first)
    ear.terminate()
    ear.wait()
    begins[name] = begin
    with wave.open(os.path.join(folder, name + '.wav'), 'wb') as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes(b''.join(pieces)[:got // 2 * 2])


end = time.time() + 1 + SECONDS + TAIL
threads = [threading.Thread(target=record, args=(f'{kind}-{person}', person, source, end))
           for person in people for kind, source in (('mic', 'voice.monitor'), ('heard', 'speaker.monitor'))]
for thread in threads:
    thread.start()
time.sleep(1)
spoken = time.time()
mouths = [subprocess.Popen(['paplay', '-d', 'voice', '--latency-msec=20', f'{work}/voice-{person}.wav'], env=server(person)) for person in people]
for mouth in mouths:
    mouth.wait()
for thread in threads:
    thread.join()
with open(os.path.join(folder, 'sound.json'), 'w', encoding='utf-8') as file:
    json.dump({'spoken': spoken, 'begins': begins}, file, indent=1)
