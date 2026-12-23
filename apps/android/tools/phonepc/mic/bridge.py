# Throwaway: whatever plays into PulseAudio's sink "mic" becomes what the emulator's microphone hears, through the emulator's own control
# (EmulatorController.injectAudio). The emulator's direct way to the sound server delivers only clicks: about 20 samples of every 325.
# An injection reaches only a microphone that is already open, so it begins anew each time Hold.java says that it holds a living card.
# argv: adb serial. Quieter than it came, because full scale was clipped; one step of noise, as any real microphone has, so that exact
# zeros in a recording can only come from Android and never from a silent room.
import collections, glob, os, random, subprocess, sys, tempfile, threading, time
from array import array

SERIAL = sys.argv[1]
SDK = os.environ['ANDROID_HOME']
RATE, STEP, LOUD, RESERVE = 16000, 320, 0.4, 15


def say(line):
    print(time.strftime('%H:%M:%S'), line, flush=True)


proto = glob.glob(SDK + '/emulator/lib/**/emulator_controller.proto', recursive=True)[0]
stubs = tempfile.mkdtemp()
subprocess.run([sys.executable, '-m', 'grpc_tools.protoc', '-I', os.path.dirname(proto), '--python_out', stubs, '--grpc_python_out', stubs, proto], check=True)
sys.path.insert(0, stubs)
import grpc, emulator_controller_pb2 as pb, emulator_controller_pb2_grpc as rpc

KIND = pb.AudioFormat(samplingRate=RATE, channels=pb.AudioFormat.Mono, format=pb.AudioFormat.AUD_FMT_S16)
NOISE = [array('h', (random.choice((-2, -1, 1, 2)) for _ in range(STEP))) for _ in range(50)]
channel = grpc.insecure_channel('localhost:8554')
grpc.channel_ready_future(channel).result(timeout=120)
room, there = collections.deque(maxlen=100), threading.Condition()
turn = 0  # which injection is the living one


def listen():
    while True:
        ear = subprocess.Popen(['parec', '--device=mic.monitor', f'--rate={RATE}', '--channels=1', '--format=s16le', '--latency-msec=20'], stdout=subprocess.PIPE)
        n = 0
        while True:
            raw = ear.stdout.read(2 * STEP)
            if len(raw) < 2 * STEP:
                break
            n += 1
            noise = NOISE[n % len(NOISE)]
            block = array('h', (int(v * LOUD) + noise[i] for i, v in enumerate(array('h', raw))))
            with there:
                room.append(block.tobytes())
                there.notify()
        say('the room fell silent, listening anew')
        time.sleep(1)


def packets(mine):
    with there:
        room.clear()
    for n in range(RESERVE):  # a reserve, or every hiccup is a hole
        yield pb.AudioPacket(format=KIND, audio=NOISE[n].tobytes())
    sent, told = 0, time.time()
    while mine == turn:
        with there:
            if not room and not there.wait(2):
                continue
            block = room.popleft()
            behind = len(room)
        yield pb.AudioPacket(format=KIND, audio=block)
        sent += 1
        if time.time() - told > 20:
            told = time.time()
            say(f'injection {mine}: {sent * STEP / RATE:.0f} s given, {behind * STEP / RATE:.2f} s waiting')


def inject():
    global turn
    turn += 1
    mine = turn
    time.sleep(0.5)
    while mine == turn:
        say(f'injection {mine} begins')
        call = rpc.EmulatorControllerStub(channel).injectAudio.future(packets(mine))
        while mine == turn and not call.done():
            time.sleep(0.1)
        if call.done():
            say(f'injection {mine} ended: {call.code()} {str(call.details())[:200]}')
        call.cancel()
        time.sleep(0.5)


threading.Thread(target=listen, daemon=True).start()
say('ready')
while True:
    log = subprocess.Popen([SDK + '/platform-tools/adb', '-s', SERIAL, 'logcat', '-T', '1', '-s', 'MICPROBE:I'], stdout=subprocess.PIPE, text=True, errors='replace')
    for line in log.stdout:
        if 'HOLDS' in line:
            say(line.strip())
            threading.Thread(target=inject, daemon=True).start()
    time.sleep(1)
