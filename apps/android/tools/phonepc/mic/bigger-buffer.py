"""The emulator's sound card gets a buffer of 128 ms instead of 32 ms: a phone that is late by more than the buffer once has a dead microphone.
Android's driver reads the size from two ro. properties, which nobody may set after the start; so their one digit is written where they lie.
An emulator only: needs root. Usage: bigger-buffer.py <adb> <serial>; afterwards the driver must start anew."""
import io, subprocess, sys, tarfile

adb = [sys.argv[1], '-s', sys.argv[2]]
assert sys.argv[2].startswith('emulator-'), 'an emulator only'
WANTED = {b'ro.hardware.audio.tinyalsa.period_size_multiplier': b'8', b'ro.hardware.audio.tinyalsa.period_count': b'8'}
VALUE = 92  # bytes a value takes; the property's full name follows it (bionic: struct prop_info)

areas = subprocess.run([*adb, 'exec-out', 'su 0 tar -cf - -C /dev __properties__ 2>/dev/null'], capture_output=True, check=True).stdout
with tarfile.open(fileobj=io.BytesIO(areas)) as tar:
    for member in tar:
        if not member.isfile():
            continue
        data = tar.extractfile(member).read()
        for name, value in WANTED.items():
            at = data.find(name + b'\0')
            if at < VALUE:
                continue
            old = data[at - VALUE:at].split(b'\0')[0]
            print(f'{name.decode()} = {old!r} in {member.name} at {at - VALUE}', flush=True)
            assert len(old) == 1 and old.isdigit(), 'not the place that was expected'
            subprocess.run([*adb, 'shell', f"su 0 sh -c 'printf {value.decode()} | dd of=/dev/{member.name} bs=1 seek={at - VALUE} conv=notrunc'"], check=True)
# Android keeps a second copy for older apps, so each lies in two places; what counts is what a reader gets now
for name, value in WANTED.items():
    now = subprocess.run([*adb, 'shell', f'getprop {name.decode()}'], capture_output=True, check=True).stdout.strip()
    assert now == value, f'{name.decode()} is {now!r}, not {value!r}'
