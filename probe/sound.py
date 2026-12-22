# Throwaway: what the emulator really plays. One line per half second: epoch, strength of 700 Hz (the agent), of 1500 Hz (the rival).
import math, struct, subprocess, sys, time

RATE, SIZE = 8000, 4000


def strength(some, hertz):
    k = 2 * math.cos(2 * math.pi * hertz / RATE)
    a = b = 0.0
    for value in some:
        a, b = value + k * a - b, a
    return math.sqrt(max(0.0, a * a + b * b - k * a * b)) * 2 / len(some)


tape = subprocess.Popen(['parec', '-d', 'out.monitor', '--rate=8000', '--channels=1', '--format=s16le', '--latency-msec=100'], stdout=subprocess.PIPE)
with open(sys.argv[1], 'w', buffering=1) as out:
    while True:
        raw = tape.stdout.read(SIZE * 2)
        if len(raw) < SIZE * 2:
            break
        some = struct.unpack('<%dh' % SIZE, raw)
        out.write('%.1f %.0f %.0f\n' % (time.time(), strength(some, 700), strength(some, 1500)))
