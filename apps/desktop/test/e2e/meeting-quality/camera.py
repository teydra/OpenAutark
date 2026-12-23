"""Plays a person's clip into their virtual camera until it is ended, each picture with its number as a bar code on top:
    camera.py <person> <clip.yuv> </dev/videoN> <log>
The log holds one line a picture: its number and when the camera gave it (seconds since 1970, this machine's clock).
watch.mjs reads the bar code in the browser and score.py in a kept picture. 24 fields of equal width in the top 40 of
720 lines: white, black, 3 for the person, 16 for the number (Gray code, so a picture between two is off by one at
most), parity, black, white."""
import signal
import struct
import sys
import time

import numpy as np

W, H, FPS, STRIP, FIELDS = 1280, 720, 30, 40, 24
EDGES = [round(at * W / FIELDS) for at in range(FIELDS + 1)]


def fields(person, number):
    gray = (number & 0xFFFF) ^ ((number & 0xFFFF) >> 1)
    bits = [person >> at & 1 for at in (2, 1, 0)] + [gray >> at & 1 for at in range(15, -1, -1)]
    return [1, 0, *bits, sum(bits) & 1, 0, 1]


def main():
    import fcntl # Linux only; score.py reads the bar code anywhere
    person, clip, device, log = sys.argv[1:5]
    who = ord(person) - ord('a')
    pictures = np.memmap(clip, np.uint8, 'r').reshape(-1, W * H * 3 // 2)
    camera = open(device, 'wb', buffering=0)
    form = struct.pack('II12I', 2, 0, W, H, int.from_bytes(b'YU12', 'little'), 1, W, W * H * 3 // 2, 3, 0, 0, 0, 0, 0)  # an output, 4:2:0
    fcntl.ioctl(camera, 0xC0D05605, bytearray(form.ljust(208, b'\0')))  # VIDIOC_S_FMT
    going = True

    def stop(*_):
        nonlocal going
        going = False

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    begin, number, late = time.monotonic(), 0, 0
    with open(log, 'w', encoding='ascii', buffering=1) as kept:
        while going:
            frame = pictures[number % len(pictures)].copy()
            strip = frame[:W * STRIP].reshape(STRIP, W)
            for at, light in enumerate(fields(who, number)):
                strip[:, EDGES[at]:EDGES[at + 1]] = 225 if light else 26
            frame[W * H:W * H + W // 2 * STRIP // 2] = 128
            start = W * H + W * H // 4
            frame[start:start + W // 2 * STRIP // 2] = 128
            wait = begin + number / FPS - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            elif wait < -1 / FPS:
                late += 1
            now = time.time()
            camera.write(frame.data)
            kept.write(f'{number} {now:.4f}\n')
            number += 1
    print(f'camera {person}: {number} pictures, {late} late')


if __name__ == '__main__':
    main()
