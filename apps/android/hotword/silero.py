"""Writes app/src/main/res/raw/silero_vad.bin (VoiceEar.java reads it) from Silero's published net. Plain Python, no packages.

silero.py <silero_vad_16k.safetensors> <silero_vad.bin>
The file is https://github.com/snakers4/silero-vad at v6.3, src/silero_vad/data (MIT), SHA-256 below. Each tensor becomes 16-bit
numbers with one scale, like hey_autark.bin; the first layer (a plain spectrum) is not in it, VoiceEar works it out itself.
"""
import array, hashlib, json, math, struct, sys

SHA = "64cf7fecff23d5f1c4053940a94290b21959efae78b32b6e535f69758591797d"
TENSORS = ["conv1.weight", "conv1.bias", "conv2.weight", "conv2.bias", "conv3.weight", "conv3.bias", "conv4.weight", "conv4.bias",
           "lstm_cell.weight_ih", "lstm_cell.weight_hh", "lstm_cell.bias", "final_conv.weight", "final_conv.bias"]

data = open(sys.argv[1], "rb").read()
if hashlib.sha256(data).hexdigest() != SHA:
    raise SystemExit("another file than v6.3's")
size = struct.unpack("<Q", data[:8])[0]
head = json.loads(data[8:8 + size])


def tensor(name):
    if head[name]["dtype"] != "F32":
        raise SystemExit(f"{name} is {head[name]['dtype']}")
    a, b = head[name]["data_offsets"]
    x = array.array("f")
    x.frombytes(data[8 + size + a:8 + size + b])
    return x


net = {name: tensor(name) for name in head if name != "__metadata__"}
net["lstm_cell.bias"] = [a + b for a, b in zip(net["lstm_cell.bias_ih"], net["lstm_cell.bias_hh"])]
for row in range(258):
    for i in range(256):
        turn = 2 * math.pi * (row % 129) * i / 256
        want = (.5 - .5 * math.cos(2 * math.pi * i / 256)) * (math.cos(turn) if row < 129 else math.sin(turn))
        if abs(abs(net["stft_conv.weight"][row * 256 + i]) - abs(want)) > 1e-4:
            raise SystemExit("the first layer is no plain spectrum")
with open(sys.argv[2], "wb") as out:
    out.write(b"SV01")
    for name in TENSORS:
        x = net[name]
        scale = max(abs(v) for v in x) / 32767 or 1.0
        out.write(struct.pack("<fi", scale, len(x)) + struct.pack(f"<{len(x)}h", *(round(v / scale) for v in x)))
        print(name, len(x), f"{scale:.3g}")
