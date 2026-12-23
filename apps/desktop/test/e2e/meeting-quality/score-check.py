"""Checks score.py against sound and pictures whose faults are known, before it judges anything: score-check.py <work folder>
The voice comes back late by a known time, with a jump in the middle; pictures come late, stand still once and lose their
detail in one region only."""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from camera import EDGES, H, STRIP, W, fields
from score import RATE, REGIONS, likeness, load, number_in, picture, sound_delay, spread, understood, words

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
delays = sound_delay(mic, heard[shift:], shift)
expect('sound delay, first half', spread([delay for at, delay in delays if at < half / RATE - 1])['middle'], 179, 181)
expect('sound delay, second half', spread([delay for at, delay in delays if at > half / RATE + 1])['middle'], 319, 321)
expect('nothing found in noise', len(sound_delay(mic, noise, 0)), 0, 0)
# a line that passes nothing while nobody speaks: the recording is complete silence there
clean = [delay for _, delay in sound_delay(mic, (heard - noise)[shift:] * (np.abs(heard - noise)[shift:] > 1e-4), shift)]
expect('sound delay beside complete silence, least', min(clean), 179, 181)
expect('sound delay beside complete silence, most', max(clean), 319, 321)

# words
truth = words('The meeting starts at 5, and thirty-two people come.')
expect('words, all there', understood(truth, words('the meeting starts at five and 32 people come')), 100, 100)
expect('words, two of ten lost', understood(truth, words('the starts at five and 32 come')), 79, 81)

# pictures: every second one arrives 90 ms late, and 600 ms are missing
given = {number: 1000 + number / 30 for number in range(300)}
shown = [[0, 1, number, given[number] * 1000 + 90, 640, 360, 640, 360] for number in range(0, 300, 2) if not 100 <= number < 118]
seen, _ = picture(shown, given, 1)
expect('picture delay', seen['delay_ms']['middle'], 89, 91)
expect('longest standstill', seen['longest_ms'], 660, 672)
expect('pictures a second', seen['fps'], 13.5, 15.1)
expect('width shown', seen['tile'][0], 640, 640)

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

if wrong:
    sys.exit('wrong: ' + ', '.join(wrong))
print('score.py measures what it should')
