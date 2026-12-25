# THROWAWAY: carries the room's sound into the emulator's microphone by gRPC. /tmp/bridge-mode says how:
# real    the emulator's real-time mode: what nobody records is overwritten, so a look hears what sounds in the room, always 1.02 s late
#         (its ring holds 32767 bytes and is always full). On overflow the ring goes on at "last byte written + 1"; with whole samples that is the
#         second half of one and everything after it is garbled, so the stream is cut one byte before the end of a sample.
# gate    the blocking mode, a stream of its own for each time the phone's microphone is open (mic.sh on the phone says when)
# always  the blocking mode all the time: only to tell a deaf rig from a deaf gate, for it queues what nobody records
# Each block handed in is written to the file given as argument with the host's time at which the room gave it: nap.py counts them (rig.py).
import collections, glob, os, re, subprocess, sys, tempfile, threading, time

RATE, STEP = 16000, 640
proto = glob.glob(os.environ['ANDROID_HOME'] + '/emulator/lib/**/emulator_controller.proto', recursive=True)[0]
stubs = tempfile.mkdtemp()
subprocess.run([sys.executable, '-m', 'grpc_tools.protoc', '-I', os.path.dirname(proto), '--python_out', stubs, '--grpc_python_out', stubs, proto], check=True)
sys.path.insert(0, stubs)
import grpc, emulator_controller_pb2 as pb, emulator_controller_pb2_grpc as rpc

BLOCKS, COUNT, NEW = collections.deque(maxlen=100), 0, threading.Condition()  # the last 2 s of the room
OPEN = threading.Event()
HANDED = open(sys.argv[1], 'w') if len(sys.argv) > 1 else open(os.devnull, 'w')


def say(*what):
    print(f'{time.time():.3f}', *what, flush=True)


def mode():
    try:
        return open('/tmp/bridge-mode').read().strip() or 'real'
    except OSError:
        return 'real'


def ear():
    global COUNT
    while True:
        run = subprocess.Popen(['parec', '--raw', '--device=room.monitor', f'--rate={RATE}', '--channels=1', '--format=s16le', '--latency-msec=20'], stdout=subprocess.PIPE)
        while len(block := run.stdout.read(STEP)) == STEP:
            with NEW:
                BLOCKS.append((time.time(), block)); COUNT += 1; NEW.notify_all()
        say('the ear ended'); time.sleep(0.5)


def microphone():
    """What the phone says about its own microphone device: mic.sh prints OPEN and SHUT."""
    while True:
        run = subprocess.Popen(['adb', 'shell', 'sh /data/local/tmp/mic.sh'], stdout=subprocess.PIPE, text=True, errors='replace')
        for line in run.stdout:
            say('phone', line.strip())
            if ' OPEN' in line:
                OPEN.set()
            elif ' SHUT' in line:
                OPEN.clear()
        OPEN.clear(); time.sleep(2)


def blocks(back, on):
    """Each 20 ms of the room as it comes, `back` of them from just before."""
    at = max(0, COUNT - back)
    while on():
        with NEW:
            NEW.wait_for(lambda: COUNT > at, 0.5)
            fresh = list(BLOCKS)[-(COUNT - at):] if COUNT > at else []
            at = COUNT
        yield from fresh


def inject(number, kind, back, on, tally):
    real = {'mode': pb.AudioFormat.MODE_REAL_TIME} if kind == 'real' else {}
    form = pb.AudioFormat(samplingRate=RATE, channels=pb.AudioFormat.Mono, format=pb.AudioFormat.AUD_FMT_S16, **real)

    def packets():
        rest = b''
        for at, block in blocks(back, on):
            rest += block
            cut = len(rest) - 1 if kind == 'real' else len(rest)
            tally[0] += cut
            yield pb.AudioPacket(format=form, audio=rest[:cut])
            rest = rest[cut:]
            print('blocks', number, f'{at:.3f}', file=HANDED, flush=True)  # only now: the stub came back for more, so this one went out
    return STUB.injectAudio.future(packets())


STUB = rpc.EmulatorControllerStub(grpc.insecure_channel('localhost:8554'))
for job in (ear, microphone):
    threading.Thread(target=job, daemon=True).start()
while COUNT < 10:
    time.sleep(0.05)
say('begins', mode())
number = 0
while True:
    kind = mode()
    if kind == 'gate' and not OPEN.wait(0.5):
        continue
    began, tally = time.time(), [0]
    on = (lambda: OPEN.is_set() and mode() == 'gate') if kind == 'gate' else (lambda: mode() == kind)
    number += 1
    live = inject(number, kind, 6, on, tally)
    while on() and not live.done():
        time.sleep(0.005)
    if live.done():
        wrong = live.exception()
        if time.time() - began < 0.5:
            print('refused', number, file=HANDED, flush=True)
        say(kind, 'not taken' if time.time() - began < 0.5 else 'broke off', str(wrong and wrong.details())[:160])
        time.sleep(0.02 if kind == 'gate' else 0.5)
    else:
        live.cancel()
        say(kind, f'stream of {time.time() - began:.2f} s, {tally[0] / 2 / RATE:.2f} s of sound handed in')
