# THROWAWAY: carries the room's sound into the emulator's microphone by gRPC, in real time: what nobody records is overwritten.
import glob, os, subprocess, sys, tempfile, time

RATE = 16000
proto = glob.glob(os.environ['ANDROID_HOME'] + '/emulator/lib/**/emulator_controller.proto', recursive=True)[0]
stubs = tempfile.mkdtemp()
subprocess.run([sys.executable, '-m', 'grpc_tools.protoc', '-I', os.path.dirname(proto), '--python_out', stubs, '--grpc_python_out', stubs, proto], check=True)
sys.path.insert(0, stubs)
import grpc, emulator_controller_pb2 as pb, emulator_controller_pb2_grpc as rpc

form = pb.AudioFormat(samplingRate=RATE, channels=pb.AudioFormat.Mono, format=pb.AudioFormat.AUD_FMT_S16, mode=pb.AudioFormat.MODE_REAL_TIME)


def packets():
    ear = subprocess.Popen(['parec', '--raw', '--device=room.monitor', f'--rate={RATE}', '--channels=1', '--format=s16le', '--latency-msec=20'], stdout=subprocess.PIPE)
    try:
        while True:
            block = ear.stdout.read(640)
            if len(block) < 640:
                return
            yield pb.AudioPacket(format=form, audio=block)
    finally:
        ear.kill()


while True:
    try:
        rpc.EmulatorControllerStub(grpc.insecure_channel('localhost:8554')).injectAudio(packets())
        print(time.time(), 'the stream ended', flush=True)
    except grpc.RpcError as wrong:
        print(time.time(), wrong.code(), wrong.details(), flush=True)
    time.sleep(0.5)
