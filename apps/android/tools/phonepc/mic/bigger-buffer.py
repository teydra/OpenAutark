"""The emulator's sound card gets another buffer than its 32 ms: a phone that is late by more than the buffer once has a dead microphone.
Android's driver reads the size from two ro. properties, which nobody may set after the start; so their one digit is changed where they lie,
by writing the whole file over itself in place (never shorter, not even for a moment: every process has it mapped).
What does not read back right is put back as it was, and the exit code is 3. An emulator only: needs root.
Usage: bigger-buffer.py <adb> <serial> <size multiplier> <count>; afterwards the driver must start anew. 16 ms x multiplier = the buffer."""
import io, os, subprocess, sys, tarfile, tempfile

adb = [sys.argv[1], '-s', sys.argv[2]]
assert sys.argv[2].startswith('emulator-'), 'an emulator only'
WANTED = {b'ro.hardware.audio.tinyalsa.period_size_multiplier': sys.argv[3].encode(), b'ro.hardware.audio.tinyalsa.period_count': sys.argv[4].encode()}
assert all(len(value) == 1 and value.isdigit() for value in WANTED.values()), 'one digit each'
VALUE = 92  # bytes a value takes; the property's full name follows it (bionic: struct prop_info)
COPY = '/data/local/tmp/area'


def root(line):
    done = subprocess.run([*adb, 'shell', f"su 0 sh -c '{line}'"], capture_output=True)
    return (done.stdout + done.stderr).decode(errors='replace').strip()


def put(member, data):
    with tempfile.NamedTemporaryFile(delete=False) as file:
        file.write(data)
    subprocess.run([*adb, 'push', file.name, COPY], check=True, capture_output=True)
    os.unlink(file.name)
    said = root(f'cat {COPY} 1<>/dev/{member}; stat -c "%s %a %U" /dev/{member}; cmp {COPY} /dev/{member} && echo same; rm {COPY}')
    print(f'{member}: {len(data)} bytes written over it; now: {said!r}', flush=True)


def reads():
    return {name: root(f'getprop {name.decode()}').encode() for name in WANTED}  # as root: Android gives the plain shell an empty answer for these


print('before:', reads(), flush=True)
areas = subprocess.run([*adb, 'exec-out', 'su 0 tar -cf - -C /dev __properties__ 2>/dev/null'], capture_output=True, check=True).stdout
before = {}
with tarfile.open(fileobj=io.BytesIO(areas)) as tar:
    for member in tar:
        if not member.isfile():
            continue
        data = tar.extractfile(member).read()
        after = bytearray(data)
        for name, value in WANTED.items():
            at = data.find(name + b'\0')
            if at < VALUE:
                continue
            old = data[at - VALUE:at].split(b'\0')[0]
            print(f'{name.decode()} = {old!r} in {member.name} at {at - VALUE} of {len(data)}, its head {data[at - VALUE - 4:at - VALUE].hex()}', flush=True)
            if len(old) == 1 and old.isdigit():
                after[at - VALUE:at - VALUE + 1] = value
        if after != data:
            before[member.name] = data
            put(member.name, bytes(after))
now = reads()
print('after:', now, flush=True)
if now != WANTED:  # a smaller buffer is worse than a larger one, a damaged list of properties is worse than both
    for member, data in before.items():
        put(member, data)
    print('NOT CHANGED, put back:', reads(), flush=True)
    sys.exit(3)
