"""What a shaped line really does, before anything is measured through it:
    line-check.py <up|down> <person> <other> [offered kbit/s]
Sends numbered packets, large and small in turn, from one namespace to another and prints what arrives: rate, loss,
delay (5 %, middle, 95 %) and how many came out of order. Runs as root, because it enters both namespaces."""
import json
import os
import socket
import struct
import subprocess
import sys
import time

way, person, other = sys.argv[1:4]
sender, receiver = (person, other) if way == 'up' else (other, person)
RATE = float(sys.argv[4]) * 1000 if len(sys.argv) > 4 else 400_000
SECONDS = 6
LAST = 0xFFFFFFFF


def enter(name):
    with open(f'/run/netns/{name}') as space:
        os.setns(space.fileno(), os.CLONE_NEWNET)


enter(receiver)
ear = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
ear.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 8 << 20)
ear.bind(('0.0.0.0', 0))
port = ear.getsockname()[1]
shown = subprocess.run(['ip', '-4', '-o', 'addr', 'show', 'scope', 'global'], capture_output=True, text=True, check=True).stdout
address = shown.split()[3].split('/')[0]

child = os.fork()
if child == 0:
    enter(sender)
    mouth = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    begin, number, sent = time.time(), 0, 0
    while (now := time.time() - begin) < SECONDS:
        if sent * 8 <= RATE * now:
            size = 1172 if number % 2 else 72
            mouth.sendto(struct.pack('!Id', number, time.time()).ljust(size, b'.'), (address, port))
            number, sent = number + 1, sent + size + 28
        else:
            time.sleep(0.001)
    for _ in range(20):
        mouth.sendto(struct.pack('!Id', LAST, number), (address, port))
        time.sleep(0.02)
    os._exit(0)

ear.settimeout(8)
delays, highest, size, total, swapped = [], -1, 0, None, 0
try:
    while True:
        data = ear.recv(2000)
        number, sent = struct.unpack('!Id', data[:12])
        if number == LAST:
            total = int(sent)
            break
        delays.append((time.time() - sent) * 1000)
        swapped += number < highest
        highest, size = max(highest, number), size + len(data) + 28
except TimeoutError:
    pass
os.waitpid(child, 0)
total = highest + 1 if total is None else total
delays.sort()


def at(share):
    return round(delays[int(share * (len(delays) - 1))]) if delays else None


print(json.dumps({
    'person': person, 'way': way, 'offered_kbit': round(RATE / 1000), 'arrived_kbit': round(size * 8 / SECONDS / 1000),
    'lost_percent': round(100 * (1 - len(delays) / max(1, total)), 1), 'delay_ms': [at(0.05), at(0.5), at(0.95)], 'out_of_order': swapped,
}))
