"""Checks score.py against sound and pictures whose faults are known, before it judges anything: score-check.py <work folder>
The voice comes back late by a known time, with a jump in the middle; pictures come late, stand still once and for good at the
end, and lose their detail in one region only; and a large picture has to score better than a small one that was blown up."""
import os
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from camera import EDGES, H, STRIP, W, fields
from score import RATE, REGIONS, inside, likeness, load, number_in, picture, sound_delay, spread, understood, words

work = sys.argv[1]
wrong = []


def expect(what, value, low, high):
    print(f'{what}: {value} (expected {low} to {high})')
    if value is None or not low <= value <= high:
        wrong.append(what)


# sound: 180 ms late, from the middle on 320 ms, with noise and its own recording started 0.25 s later
mic = load(os.path.join(work, 'voice-a.wav'))
half, noise = len(mic) // 2, np.random.default_rng(1).normal(0, 0.005, len(mic) + 5 * RATE).astype(np.float32)
heard = noise.copy()
late, later = round(0.18 * RATE), round(0.32 * RATE)
heard[late:late + half] += 0.6 * mic[:half]
heard[half + later:half + later + len(mic) - half] += 0.6 * mic[half:]
shift = RATE // 4
delays, tried = sound_delay(mic, heard[shift:], shift)
expect('sound delay, first half', spread([delay for at, delay in delays if at < half / RATE - 1])['middle'], 179, 181)
expect('sound delay, second half', spread([delay for at, delay in delays if at > half / RATE + 1])['middle'], 319, 321)
expect('voice found again, all of it but where it jumps, %', 100 * len(delays) / tried, 95, 100)
nothing, tried = sound_delay(mic, noise, 0)
expect('nothing found in noise', len(nothing), 0, 0)
expect('pieces looked for in it', tried, 20, 1000)
half_gone = heard[shift:].copy()
half_gone[half:] = 0
found, tried = sound_delay(mic, half_gone, shift)
expect('voice found again when half of it is gone, %', 100 * len(found) / tried, 40, 60)
# a line that passes nothing while nobody speaks: the recording is complete silence there
clean = [delay for _, delay in sound_delay(mic, (heard - noise)[shift:] * (np.abs(heard - noise)[shift:] > 1e-4), shift)[0]]
expect('sound delay beside complete silence, least', min(clean), 179, 181)
expect('sound delay beside complete silence, most', max(clean), 319, 321)

# words
truth = words('The meeting starts at 5, and thirty-two people come.')
expect('words, all there', understood(truth, words('the meeting starts at five and 32 people come')), 100, 100)
expect('words, two of ten lost', understood(truth, words('the starts at five and 32 come')), 79, 81)

# pictures: every second one arrives 90 ms late, 600 ms are missing, and after 8 s nothing comes any more. As in a real page the
# newer picture is sometimes there already when one is announced, a few announcements are missed, and a few bar codes unreadable.
given = {number: 1000 + number / 30 for number in range(300)}
came = [number for number in range(0, 240, 2) if not 100 <= number < 118]
shown = []
for at, number in enumerate(came):
    there = came[min(at + (at % 7 == 3), len(came) - 1)]
    if at % 20 != 19:
        shown.append([0, *((-1, -1) if at % 25 == 8 else (1, there)), given[number] * 1000 + 90, 640, 360, 640, 360, 7_000_000 + number * 33_333, 7_000_000 + there * 33_333 + at % 3, at + 1])
own = [[1, 0, number, given[number] * 1000 + 20, 1280, 720, 200, 112, number * 33_333, number * 33_333, number + 1] for number in range(240)]
seen, _ = picture(own + shown, given, 1, 1_000_000, 1_008_100)
expect('picture delay', seen['delay_ms']['middle'], 89.9, 90.1)
expect('picture delay, 95 %', seen['delay_ms']['p95'], 89.9, 90.1)
expect('pictures timed', seen['delay_ms']['count'], 85, 111)
expect('longest standstill', seen['longest_ms'], 660, 672)
expect('pictures a second', seen['fps'], 13.6, 13.8)
expect('width shown', seen['tile'][0], 640, 640)
seen, _ = picture(own + shown, given, 1, 1_000_000, 1_010_000)
expect('longest standstill, when no more pictures come', seen['longest_ms'], 1970, 1985)
expect('standing still, %', seen['still_percent'], 26, 27)
seen, _ = picture(own, given, 1, 1_000_000, 1_010_000)
expect('standing still when the other person never appears, %', seen['still_percent'], 100, 100)

# the browser's own statistics: the other person's stream is the larger one, whatever its place
stats = [{'type': 'inbound-rtp', 'peer': 0, 'kind': 'video', 'mid': mid, 'at': at * 1000, 'bytesReceived': at * bytes_, 'framesDecoded': at * fps} for at in range(11) for mid, bytes_, fps in (('1', 500, 2), ('2', 75_000, 15))]
expect('pictures decoded a second', inside(stats, 'in')['video'][0]['decoded_fps'], 15, 15)

# the bar code in a kept picture, also when it arrives at half the size
for size in (1, 2):
    luma = np.zeros((H, W), np.float32)
    for at, light in enumerate(fields(1, 1234)):
        luma[:STRIP, EDGES[at]:EDGES[at + 1]] = 225 if light else 26
    expect(f'number in a picture, 1/{size}', number_in(luma[::size, ::size]), 1234, 1234)

# likeness: the same picture, and one whose leaves are smeared
clip = np.memmap(os.path.join(work, 'camera-a.yuv'), np.uint8, 'r')[:W * H].reshape(H, W)
smeared = clip.astype(np.float32).copy()
x, y, wide, high = REGIONS['leaves']
part = smeared[y:y + high, x:x + wide]
smeared[y:y + high, x:x + wide] = sum(np.roll(part, (down, side), (0, 1)) for down in range(-4, 5) for side in range(-4, 5)) / 81
cut = lambda image, region: image[region[1]:region[1] + region[3], region[0]:region[0] + region[2]]
expect('likeness, untouched face', likeness(cut(clip, REGIONS['face']), cut(smeared, REGIONS['face'])), 50, 61)
expect('likeness, smeared leaves', likeness(cut(clip, REGIONS['leaves']), cut(smeared, REGIONS['leaves'])), 0.5, 9)

# and what an encoder makes of it: 720 lines at their bitrate against 360 at theirs, blown up to the same size
moving = np.memmap(os.path.join(work, 'camera-a.yuv'), np.uint8, 'r').reshape(-1, W * H * 3 // 2)
def sent(lines, kbit):
    with tempfile.TemporaryDirectory() as folder:
        raw, coded, back = (os.path.join(folder, name) for name in ('raw.yuv', 'coded.webm', 'back.yuv'))
        moving[:180:2].tofile(raw)  # 15 a second, as the app sends
        ffmpeg = ['ffmpeg', '-v', 'error', '-y']
        size = ['-f', 'rawvideo', '-pix_fmt', 'yuv420p']
        subprocess.run([*ffmpeg, *size, '-s', f'{W}x{H}', '-r', '15', '-i', raw, '-vf', f'scale=-2:{lines}', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '6', '-b:v', f'{kbit}k', '-maxrate', f'{kbit}k', '-bufsize', f'{kbit}k', coded], check=True)
        subprocess.run([*ffmpeg, '-i', coded, *size, back], check=True)
        wide = lines * W // H
        last = np.fromfile(back, np.uint8).reshape(-1, wide * lines * 3 // 2)[-1][:wide * lines].reshape(lines, wide)
    return np.asarray(Image.fromarray(last.astype(np.float32), 'F').resize((W, H), Image.BICUBIC))


original = moving[178][:W * H].reshape(H, W)
large, little = (likeness(original[STRIP:], sent(*way)[STRIP:]) for way in ((720, 1700), (360, 600)))
expect('likeness, 360 lines blown up', little, 3, 25)
expect('likeness, what 720 lines add', large - little, 0.5, 25)

if wrong:
    sys.exit('wrong: ' + ', '.join(wrong))
print('score.py measures what it should')
