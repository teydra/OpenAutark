"""Turns what run.mjs kept into values and one table:
    score.py <work folder> <out folder>       every run in there; writes scores.json and table.md beside them
    score.py --table <table.md> <scores.json …>  one table of several outs, each value the middle of all runs of its line
Every value is seen from outside the product (what went into microphone and camera, what came out of speaker and window);
only codec, bitrate, loss, round trip, decoded pictures and made-up sound come from the browser's own statistics. One row
per line and direction: "a → b" is a's voice and picture as b hears and sees them. b sits on the shaped line.
What the delays hold: the picture's ends when the browser hands it to the screen (which shows it about one refresh later);
the sound's holds the buffers of this machine's own sound system. Both are the same for every product measured here, so
compare two products or two lines, and do not read one value as what a person at home would have."""
import json
import os
import re
import statistics
import sys
import wave

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # python3 -I leaves it out
from camera import EDGES, FIELDS, H, STRIP, W, fields

RATE = 16000
STILL = 250  # ms without a new picture that a person sees as standing still
SAME = 500  # µs: two time stamps of one picture differ only by rounding
# One row of watch.mjs: the <video>, whose camera and which picture could be read, when a picture was handed to the screen, its
# size, the size of its tile, the stamp of the picture that was announced, the stamp of the one that was read, pictures so far.
FIELDS_OF_SHOWN = ('video', 'who', 'number', 'at', 'wide', 'high', 'tile_wide', 'tile_high', 'announced', 'read', 'presented')
# Regions of the clip (x, y, width, height at 1280x720): where the bits go.
REGIONS = {'all': (0, STRIP, W, H - STRIP), 'face': (440, 130, 400, 400), 'wall': (60, 80, 300, 240), 'leaves': (924, 84, 312, 276)}


def load(path):
    with wave.open(path) as file:
        rate, pcm = file.getframerate(), np.frombuffer(file.readframes(file.getnframes()), '<i2').astype(np.float32) / 32768
    step = rate // RATE
    pcm = pcm[:len(pcm) // step * step]
    return np.convolve(pcm, np.hanning(2 * step + 1)[1:-1] / step, 'same')[::step] if step > 1 else pcm


def spread(values):
    if not len(values):
        return None
    return {'middle': round(float(np.median(values)), 1), 'p95': round(float(np.percentile(values, 95)), 1), 'count': len(values)}


def sound_delay(mic, heard, shift):
    """[(second in the microphone's recording, delay in ms)]: where each 1.5 s of the voice comes out again, and how many such
    pieces were looked for. `shift`: how much later the second recording began, in samples."""
    width, reach, found, tried = int(1.5 * RATE), 5 * RATE, [], 0
    loud = float(np.sqrt((mic ** 2).mean())) + 1e-9
    for start in range(0, len(mic) - width, RATE // 2):
        piece = mic[start:start + width]
        if np.sqrt((piece ** 2).mean()) < 0.7 * loud:
            continue
        begin = start - shift
        room = np.zeros(width + reach, np.float32)
        low, high = max(0, begin), min(len(heard), begin + width + reach)
        if high <= low:
            continue
        tried += 1
        room[low - begin:high - begin] = heard[low:high]
        size = 1 << (len(room) + width).bit_length()
        fit = np.fft.irfft(np.fft.rfft(room, size) * np.conj(np.fft.rfft(piece, size)), size)[:reach]
        energy = np.concatenate([[0], np.cumsum(room.astype(np.float64) ** 2)])
        there, own = energy[width:width + reach] - energy[:reach], float((piece.astype(np.float64) ** 2).sum())
        # complete silence fits everything once it is divided by next to nothing: only what is loud enough to be the voice counts
        near = np.where(there > 0.0025 * own, fit / np.sqrt(np.maximum(there, 1e-9) * own), 0)
        best = int(near.argmax())
        if near[best] > 0.45:
            found.append(((start + width / 2) / RATE, best / RATE * 1000))
    return found, tried


def words(text):
    numbers = {'32': 'thirty two', '35': 'thirty five', '40': 'forty', '11': 'eleven', '2': 'two', '3': 'three', '5': 'five', '7': 'seven'}
    text = re.sub(r'\d+', lambda one: numbers.get(one.group(), one.group()), text.lower())
    text = text.replace('neighbors', 'neighbours')
    return re.findall(r"[a-z']+", text.replace('-', ' '))


def understood(truth, heard):
    """Share of the words said that arrived, in order (the longest common part), in %."""
    row = [0] * (len(heard) + 1)
    for one in truth:
        before = 0
        for at, other in enumerate(heard, 1):
            before, row[at] = row[at], before + 1 if one == other else max(row[at], row[at - 1])
    return 100 * row[-1] / max(1, len(truth))


def ears():
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        return None
    model = WhisperModel('small.en', device='cpu', compute_type='int8')
    return lambda pcm: ' '.join(part.text for part in model.transcribe(pcm, language='en', beam_size=5, vad_filter=False, condition_on_previous_text=False)[0])


def box(image, size):
    total = np.pad(image, ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    return (total[size:, size:] - total[:-size, size:] - total[size:, :-size] + total[:-size, :-size]) / size ** 2


def likeness(one, other):
    """SSIM of two brightness pictures as decibels: 10 is mush, 20 is close to the original, +1 is a visible step."""
    x, y = one.astype(np.float64), other.astype(np.float64)
    mx, my = box(x, 8), box(y, 8)
    vx, vy, both = box(x * x, 8) - mx * mx, box(y * y, 8) - my * my, box(x * y, 8) - mx * my
    ssim = (2 * mx * my + 6.5025) * (2 * both + 58.5225) / ((mx * mx + my * my + 6.5025) * (vx + vy + 58.5225))
    return -10 * np.log10(max(1e-6, 1 - float(ssim.mean())))


def bright(image):
    """The Y of a video picture (BT.709, limited range), from what the browser painted."""
    rgb = np.asarray(image.convert('RGB'), np.float32)
    return 16 + (0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]) * 219 / 255


def number_in(luma):
    high, wide = luma.shape
    row = luma[int(high * 10 / 720):max(int(high * 10 / 720) + 1, int(high * 30 / 720))].mean(0)
    light = [row[int((EDGES[at] + 18) * wide / W):int((EDGES[at + 1] - 18) * wide / W) + 1].mean() for at in range(FIELDS)]
    bits = [int(value > (light[0] + light[1]) / 2) for value in light]
    value = last = 0
    for bit in bits[5:21]:
        last ^= bit
        value = value * 2 + last
    return value if fields(bits[2] * 4 + bits[3] * 2 + bits[4], value) == bits else None


def quality(work, folder, speaker, listener, window):
    """Against the original as the listener sees both, in the size of their window's tile, and against all 720 lines of it."""
    from PIL import Image
    clip = np.memmap(os.path.join(work, f'camera-{speaker}.yuv'), np.uint8, 'r').reshape(-1, W * H * 3 // 2)
    found, wrong = {name: [] for name in ('shown', *REGIONS)}, 0
    tile = (window[0], round(window[0] * H / W))
    top = -(-STRIP * tile[1] // H)
    pictures = os.path.join(folder, 'pictures')
    for name in sorted(os.listdir(pictures)):
        if not name.startswith(f'{speaker}-{listener}-'):
            continue
        number = int(name.split('-')[2][:-4])
        image = Image.open(os.path.join(pictures, name))
        if number_in(bright(image)) != number:
            wrong += 1
            continue
        shown = bright(image.resize((W, H), Image.BICUBIC))
        truth = clip[number % len(clip)][:W * H].reshape(H, W)
        small = np.asarray(Image.fromarray(truth.astype(np.float32), 'F').resize(tile, Image.BICUBIC))
        found['shown'].append(likeness(small[top:], bright(image.resize(tile, Image.BICUBIC))[top:]))
        for region, (x, y, wide, high) in REGIONS.items():
            found[region].append(likeness(truth[y:y + high, x:x + wide], shown[y:y + high, x:x + wide]))
    return {name: round(float(np.median(values)), 1) if values else None for name, values in found.items()} | {'pictures': len(found['all']), 'unread': wrong}


def picture(shown, given, who, begin, end):
    """What of one camera appeared in the other's window between `begin` and `end` (ms): delay, pace and standstills."""
    videos = {}
    for one in shown:
        row = dict(zip(FIELDS_OF_SHOWN, one, strict=True))
        videos.setdefault(row['video'], []).append(row)
    times, nameless, pace, sizes, tiles = {}, [], [0], [], []
    for rows in videos.values():
        owners = [row['who'] for row in rows if row['who'] >= 0]
        if not owners or statistics.mode(owners) != who:
            continue
        numbers = {}  # which picture each row announced: read there, or in an earlier row that already showed the newer one
        for at, row in enumerate(rows):
            if row['who'] == who and row['number'] in given:
                own = next((later for later in range(at, min(at + 4, len(rows))) if abs(rows[later]['announced'] - row['read']) <= SAME), None)
                if own is not None:
                    numbers[own] = row['number']
        for at, row in enumerate(rows):
            if at not in numbers:
                nameless.append(row['at'])  # a new picture all the same, only its number was not read in time
            else:
                times[numbers[at]] = min(row['at'], times.get(numbers[at], row['at']))
        pace.append(rows[-1]['presented'] - rows[0]['presented'] + 1)  # also the pictures whose announcement was missed
        sizes += [f"{row['wide']}x{row['high']}" for row in rows]
        tiles += [(row['tile_wide'], row['tile_high']) for row in rows]
    # begin and end count as well: a picture that stands still for good does so until the end
    moments = np.array([begin, *sorted(at for at in [*nameless, *times.values()] if begin < at < end), end])
    gaps, long = np.diff(moments), end - begin
    delays = sorted((at, at - given[number] * 1000) for number, at in times.items())
    return {
        'delay_ms': spread([delay for _, delay in delays]), 'fps': round(1000 * max(pace) / long, 1),
        'still_per_minute': round(float((gaps > STILL).sum() / long * 60000), 1), 'still_percent': round(float(100 * gaps[gaps > STILL].sum() / long), 1),
        'longest_ms': round(float(gaps.max())), 'size': statistics.mode(sizes) if sizes else None, 'tile': statistics.mode(tiles) if tiles else None,
    }, delays

def inside(stats, kind):
    """The listener's or the speaker's own statistics over the measured time."""
    rows = {}
    for one in stats:
        if one['type'] == ('inbound-rtp' if kind == 'in' else 'outbound-rtp'):
            rows.setdefault((one['peer'], one.get('mid'), one['kind']), []).append(one)
    result = {}
    for (_, mid, media), all_ in rows.items():
        first, last = all_[0], all_[-1]
        seconds = (last['at'] - first['at']) / 1000
        size = 'bytesReceived' if kind == 'in' else 'bytesSent'
        if seconds < 5 or last.get(size, 0) - first.get(size, 0) < 1000:
            continue
        step = lambda name: last.get(name, 0) - first.get(name, 0)
        entry = {'codec': last.get('codec'), 'kbit': round(step(size) * 8 / seconds / 1000)}
        if kind == 'in':
            if media == 'video':
                entry['decoded_fps'] = round(step('framesDecoded') / seconds, 1)
            entry['lost_percent'] = round(100 * step('packetsLost') / max(1, step('packetsReceived') + step('packetsLost')), 1)
            if media == 'audio':
                entry['made_up_percent'] = round(100 * (step('concealedSamples') - step('silentConcealedSamples')) / max(1, step('totalSamplesReceived')), 1)
                entry['buffer_ms'] = round(1000 * step('jitterBufferDelay') / max(1, step('jitterBufferEmittedCount')))
                entry['stretched_percent'] = round(100 * step('insertedSamplesForDeceleration') / max(1, step('totalSamplesReceived')), 2)
                entry['hurried_percent'] = round(100 * step('removedSamplesForAcceleration') / max(1, step('totalSamplesReceived')), 2)
        elif media == 'video':
            limits = [one.get('qualityLimitationReason') for one in all_]
            entry['limited'] = {name: round(100 * limits.count(name) / len(limits)) for name in ('none', 'bandwidth', 'cpu', 'other')}
            entry['encoder'] = last.get('encoderImplementation')
            entry['encode_ms'] = round(1000 * step('totalEncodeTime') / max(1, step('framesEncoded')), 1)
        result.setdefault(media, []).append(entry | {'mid': mid})
    for all_ in result.values():
        all_.sort(key=lambda entry: -entry['kbit'])  # the first is the other person, also where a page keeps more streams than people
    trips = [one['rtt'] * 1000 for one in stats if one['type'] == 'pair' and one.get('rtt') is not None]
    return result | {'round_trip_ms': spread(trips)}


def main(work, out):
    listen = ears()
    with open(os.path.join(work, 'turns.json'), encoding='utf-8') as file:
        turns = json.load(file)['turns']
    scores = {}
    for name in sorted(os.listdir(out)):
        folder = os.path.join(out, name)
        if not os.path.exists(os.path.join(folder, 'sound.json')) or not os.path.exists(os.path.join(folder, 'seen-b.json')):
            continue
        with open(os.path.join(folder, 'sound.json'), encoding='utf-8') as file:
            begins = json.load(file)['begins']
        seen, given = {}, {}
        for person in 'ab':
            with open(os.path.join(folder, f'camera-{person}.txt'), encoding='ascii') as file:
                given[person] = {int(number): float(at) for number, at in (line.split() for line in file if len(line.split()) == 2)}
            with open(os.path.join(folder, f'seen-{person}.json'), encoding='utf-8') as file:
                seen[person] = json.load(file)
        for speaker, listener in (('a', 'b'), ('b', 'a')):
            mic, heard = load(os.path.join(folder, f'mic-{speaker}.wav')), load(os.path.join(folder, f'heard-{listener}.wav'))
            shift = round((begins[f'heard-{listener}'] - begins[f'mic-{speaker}']) * RATE)
            sound, tried = sound_delay(mic, heard, shift)
            watched, delays = picture(seen[listener]['shown'], given[speaker], ord(speaker) - 97, seen[listener]['begin'], seen[listener]['end'])
            lips = []
            for second, delay in sound:
                moment = (begins[f'mic-{speaker}'] + second) * 1000 + delay
                near = [late for at, late in delays if abs(at - moment) < 750]
                if near:
                    lips.append(float(np.median(near)) - delay)
            truth = words(' '.join(turn['text'] for turn in turns if turn['person'] == speaker))
            row = {
                'sound_delay_ms': spread([delay for _, delay in sound]), 'voice_found_percent': round(100 * len(sound) / max(1, tried), 1), 'picture': watched, 'picture_minus_sound_ms': spread(lips),
                'likeness_db': quality(work, folder, speaker, listener, watched['tile']) if watched['tile'] else None, 'sent': inside(seen[speaker]['stats'], 'out'), 'got': inside(seen[listener]['stats'], 'in'),
                'offer_characters': seen[speaker]['sdp'],
            }
            if listen:
                text, control = listen(heard), listen(mic)
                row['words_percent'], row['words_control_percent'] = round(understood(truth, words(text)), 1), round(understood(truth, words(control)), 1)
                row['text'] = text.strip()
            scores[f'{name} {speaker}→{listener}'] = row
            print(name, speaker, '→', listener, json.dumps({key: value for key, value in row.items() if key != 'text'}, ensure_ascii=False), flush=True)
    with open(os.path.join(out, 'scores.json'), 'w', encoding='utf-8') as file:
        json.dump(scores, file, indent=1, ensure_ascii=False)

    table(os.path.join(out, 'table.md'), [scores])


COLUMNS = {
    'Words %': ('words_percent',), 'of (as spoken)': ('words_control_percent',), 'Voice found %': ('voice_found_percent',), 'Sound delay ms': ('sound_delay_ms', 'middle'), '95 %': ('sound_delay_ms', 'p95'),
    'Picture delay ms': ('picture', 'delay_ms', 'middle'), '95 % ': ('picture', 'delay_ms', 'p95'), 'Picture minus sound ms': ('picture_minus_sound_ms', 'middle'),
    'Likeness as shown dB': ('likeness_db', 'shown'), 'against 720p': ('likeness_db', 'all'), 'Face': ('likeness_db', 'face'), 'Wall': ('likeness_db', 'wall'), 'Leaves': ('likeness_db', 'leaves'), 'Pictures/s': ('picture', 'fps'), 'decoded/s': ('got', 'video', 0, 'decoded_fps'),
    'Standing still %': ('picture', 'still_percent'), 'Longest still ms': ('picture', 'longest_ms'), 'Made-up sound %': ('got', 'audio', 0, 'made_up_percent'),
    'Sound packets lost %': ('got', 'audio', 0, 'lost_percent'), 'Round trip ms': ('got', 'round_trip_ms', 'middle'),
    'Video kbit/s': ('got', 'video', 0, 'kbit'), 'Codec': ('got', 'video', 0, 'codec'), 'Size': ('picture', 'size'), 'Shown': ('picture', 'tile', 0), 'Held back by the CPU %': ('sent', 'video', 0, 'limited', 'cpu'),
}


def reach(value, way):
    for step in way:
        try:
            value = value[step]
        except (KeyError, IndexError, TypeError):
            return None
    return value


def table(path, many):
    """One row per line and direction, each value the middle of its runs; one that some runs do not have says so."""
    rows = {}
    for scores in many:
        for name, row in scores.items():
            run, way = name.split(' ')
            rows.setdefault(f"{run.rsplit('.', 1)[0]} {way}", []).append(row)
    lines = ['| Line | Runs | ' + ' | '.join(COLUMNS) + ' |', '|' + '---|' * (len(COLUMNS) + 2)]
    for name, runs in rows.items():
        cells = []
        for way in COLUMNS.values():
            values = [value for value in (reach(row, way) for row in runs) if value is not None]
            if not values:
                cells.append('–')
                continue
            cell = '/'.join(sorted(set(values))) if isinstance(values[0], str) else f'{statistics.median(values):g}'
            cells.append(cell if len(values) == len(runs) else f'{cell} ({len(values)} of {len(runs)})')
        lines.append(f"| {name} | {len(runs)} | {' | '.join(cells)} |")
    with open(path, 'w', encoding='utf-8') as file:
        file.write('\n'.join(lines) + '\n')
    print('\n'.join(lines))


if __name__ == '__main__':
    if sys.argv[1] == '--table':
        table(sys.argv[2], [json.load(open(name, encoding='utf-8')) for name in sys.argv[3:]])
    else:
        main(*sys.argv[1:3])
