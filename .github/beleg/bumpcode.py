# The same APK with only android:versionCode changed in the binary manifest (to test "the app updates itself").
# Usage: python3 -I bumpcode.py <unsigned.apk> <target.apk> <new code>
import struct
import sys
import zipfile

VERSION_CODE = 0x0101021b


def patch(xml, new):
    b = bytearray(xml)
    pos, ids, done = 8, [], []
    while pos + 8 <= len(b):
        kind, header, size = struct.unpack_from('<HHI', b, pos)
        if kind == 0x0180:
            ids = list(struct.unpack_from(f'<{(size - header) // 4}I', b, pos + header))
        if kind == 0x0102:
            ext = pos + header
            start, each, count = struct.unpack_from('<HHH', b, ext + 8)
            for k in range(count):
                a = ext + start + k * each
                name = struct.unpack_from('<I', b, a + 4)[0]
                if name < len(ids) and ids[name] == VERSION_CODE:
                    dtype = b[a + 15]
                    old = struct.unpack_from('<I', b, a + 16)[0]
                    assert dtype == 0x10, f'unexpected type {dtype}'
                    struct.pack_into('<I', b, a + 16, new)
                    done.append(old)
        pos += size
    assert len(done) == 1, done
    print(f'versionCode {done[0]} -> {new}')
    return bytes(b)


src, dst, new = sys.argv[1], sys.argv[2], int(sys.argv[3])
with zipfile.ZipFile(src) as a, zipfile.ZipFile(dst, 'x') as z:
    for info in a.infolist():
        data = a.read(info.filename)
        if info.filename == 'AndroidManifest.xml':
            data = patch(data, new)
        z.writestr(info, data, compress_type=info.compress_type)
