# Throwaway: a voice into the emulator's microphone through its own control (EmulatorController.injectAudio), after Voice Builder's
# rig (ci/recording-voice-1, probe/drive.py). argv: speech wav. Reads "start" and "stop" on stdin, one a line; answers "<word> done".
# "start" while a feed runs begins it anew: a feed sometimes never arrives, and one the emulator no longer reads stands still.
import glob, os, subprocess, sys, tempfile, threading, time


def say(line):
    print(line, flush=True)


proto = glob.glob(os.environ['ANDROID_HOME'] + '/emulator/lib/**/emulator_controller.proto', recursive=True)[0]
stubs = tempfile.mkdtemp()
subprocess.run([sys.executable, '-m', 'grpc_tools.protoc', '-I', os.path.dirname(proto), '--python_out', stubs, '--grpc_python_out', stubs, proto], check=True)
sys.path.insert(0, stubs)
import grpc, emulator_controller_pb2 as pb, emulator_controller_pb2_grpc as rpc

RATE, STEP = 16000, 320
VOICE = subprocess.run(['ffmpeg', '-v', 'error', '-i', sys.argv[1], '-ac', '1', '-ar', str(RATE), '-f', 's16le', '-'], capture_output=True, check=True).stdout
VOICE = VOICE[:len(VOICE) // (2 * STEP) * (2 * STEP)]
KIND = pb.AudioFormat(samplingRate=RATE, channels=pb.AudioFormat.Mono, format=pb.AudioFormat.AUD_FMT_S16)
channel = grpc.insecure_channel('localhost:8554')
grpc.channel_ready_future(channel).result(timeout=60)
live, fed = None, {'at': 0.0, 'when': time.time()}


def packets(over):
    began, sent = time.time(), 0
    while not over.is_set():
        at = sent * 2 * STEP % len(VOICE)
        fed['at'], fed['when'] = sent * STEP / RATE, time.time()
        yield pb.AudioPacket(format=KIND, audio=VOICE[at:at + 2 * STEP])
        sent += 1
        ahead = sent * STEP / RATE - (time.time() - began) - 1.0  # a second in hand: with less the queue ran dry
        if ahead > 0:
            time.sleep(ahead)


def stop():
    global live
    if live:
        call, over = live
        live = None
        say(f'the feed stood at {fed["at"]:.1f} s, its last packet went {time.time() - fed["when"]:.1f} s ago')
        over.set()
        call.cancel()
        time.sleep(0.5)


say('ready')
for line in sys.stdin:
    word = line.strip()
    stop()
    if word == 'start':
        over = threading.Event()
        call = rpc.EmulatorControllerStub(channel).injectAudio.future(packets(over))
        call.add_done_callback(lambda ended: say(f'the feed ended: {ended.code()} {str(ended.details())[:160]}'))
        live = (call, over)
    say(f'{word} done')
stop()
