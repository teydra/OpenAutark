"""What everybody in a measured meeting shows and says, the same in every run and for every product:
    input.py <work folder>
camera-<person>.yuv   1280x720, 30 pictures a second, 10 s forward and back: a person in front of a wall, with a window
                      into a meadow. A smooth wall, a face and fine leaves in one picture, so it shows where the bits go.
voice-<person>.wav    words.txt spoken in turns; while one speaks, the others are silent.
turns.json            who speaks from when to when.
The clips are the usual test sequences for video calls from media.xiph.org; only the part needed is fetched."""
import json
import os
import subprocess
import sys
import urllib.request
import wave
from concurrent.futures import ThreadPoolExecutor

import numpy as np

work = sys.argv[1]
here = os.path.dirname(os.path.abspath(__file__))
SITE = 'https://media.xiph.org/video/derf/y4m/'
FRAME = 1280 * 720 * 3 // 2 + 6  # a y4m picture: "FRAME\n" and the planes
FACES = {'a': 'Johnny_1280x720_60.y4m', 'b': 'KristenAndSara_1280x720_60.y4m'}
MEADOW = 'in_to_tree_420_720p50.y4m'
VOICES = {'a': 'en_US-lessac-medium', 'b': 'en_US-ryan-medium'}
RATE = 48000


def fetch(name, frames):
    path = os.path.join(work, 'clips', name)
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        size, piece = 200 + frames * FRAME, 16 << 20

        def part(start):  # the site gives one connection about 0.8 MB/s, so eight fetch side by side
            ask = urllib.request.Request(SITE + name, headers={'Range': f'bytes={start}-{min(start + piece, size) - 1}'})
            with urllib.request.urlopen(ask, timeout=120) as page:
                return page.read()

        with ThreadPoolExecutor(8) as pool, open(path + '.part', 'wb') as out:
            for got in pool.map(part, range(0, size, piece)):
                out.write(got)
        os.rename(path + '.part', path)
    return path


def picture(person):
    kept = os.path.join(work, 'kept', f'camera-{person}.mkv')  # small enough for the workflow's cache
    if not os.path.exists(kept):
        os.makedirs(os.path.dirname(kept), exist_ok=True)
        graph = ('[0:v]fps=30,trim=end_frame=150,setpts=PTS-STARTPTS[face];'
                 '[1:v]setpts=N/30/TB,fps=30,trim=end_frame=150,crop=336:300:480:400,drawbox=c=0x303030:t=8[meadow];'
                 '[face][meadow]overlay=912:72:shortest=1,format=yuv420p,split[there][again];'
                 '[again]reverse[back];[there][back]concat=n=2:v=1,setpts=N/30/TB[out]')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', fetch(FACES[person], 300), '-i', fetch(MEADOW, 150), '-filter_complex', graph, '-map', '[out]',
                        '-r', '30', '-c:v', 'libx264', '-preset', 'medium', '-crf', '6', kept], check=True)
    raw = os.path.join(work, f'camera-{person}.yuv')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', kept, '-f', 'rawvideo', '-pix_fmt', 'yuv420p', raw], check=True)
    print(raw, os.path.getsize(raw) // (1280 * 720 * 3 // 2), 'pictures')


def spoken(person, text, at):
    path = os.path.join(work, 'kept', f'turn-{at:02}-{person}.wav')
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        models = os.path.join(work, 'voices')
        os.makedirs(models, exist_ok=True)
        if not os.path.exists(os.path.join(models, VOICES[person] + '.onnx')):
            subprocess.run([sys.executable, '-m', 'piper.download_voices', '--data-dir', models, VOICES[person]], check=True)
        subprocess.run([sys.executable, '-m', 'piper', '--data-dir', models, '-m', VOICES[person], '-f', path, '--', text], check=True)
    pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(RATE), '-f', 's16le', '-'], capture_output=True, check=True).stdout
    sound = np.frombuffer(pcm, '<i2').astype(np.float32)
    return sound * (0.1 * 32768 / max(1.0, float(np.sqrt((sound ** 2).mean()))))  # -20 dBFS, as a headset gives it


def voices():
    turns, parts, now = [], [], RATE  # a second of silence first
    with open(os.path.join(here, 'words.txt'), encoding='utf-8') as file:
        lines = [line.strip().split(': ', 1) for line in file if line.strip()]
    for at, (person, text) in enumerate(lines):
        sound = spoken(person, text, at)
        turns.append({'person': person, 'text': text, 'from': now / RATE, 'to': (now + len(sound)) / RATE})
        parts.append((person, now, sound))
        now += len(sound) + int(0.4 * RATE)
    for person in sorted({person for person, _, _ in parts}):
        whole = np.zeros(now + RATE, np.float32)
        for who, start, sound in parts:
            if who == person:
                whole[start:start + len(sound)] = sound
        with wave.open(os.path.join(work, f'voice-{person}.wav'), 'wb') as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(RATE)
            out.writeframes(np.clip(whole, -32768, 32767).astype('<i2').tobytes())
    with open(os.path.join(work, 'turns.json'), 'w', encoding='utf-8') as out:
        json.dump({'seconds': (now + RATE) / RATE, 'turns': turns}, out, indent=1)
    print(f'{len(turns)} turns, {(now + RATE) / RATE:.1f} s')


voices()
for one in FACES:
    picture(one)
