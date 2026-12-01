"""Reads dumps of the app's private storage and says, per needle, where it is. Evidence only.

Usage: analyze.py <needles.json> <out.json> <tag>=<dump.tgz> ...
Two views per needle:
  live  = what the store still returns (LevelDB: newest entry per key, deletions applied; any other file: its content)
  phys  = the bytes are still somewhere in a file (also in shadowed or deleted LevelDB entries)
Needle values (some are tokens) are never written: only needle names, key names and file paths.
"""
import hashlib
import json
import re
import struct
import sys
import tarfile
import tempfile
from pathlib import Path
from xml.etree import ElementTree

PKG = 'com.teydralab.autark.android'


def varint(b, i):
    n = s = 0
    while True:
        c = b[i]
        i += 1
        n |= (c & 0x7f) << s
        if c < 0x80:
            return n, i
        s += 7


def snappy(b, limit=64 * 1024 * 1024):
    n, i = varint(b, 0)
    if n > limit:
        raise ValueError('snappy size')
    out = bytearray()
    while i < len(b):
        t = b[i]
        i += 1
        kind = t & 3
        if kind == 0:
            ln = t >> 2
            if ln >= 60:
                extra = ln - 59
                ln = int.from_bytes(b[i:i + extra], 'little')
                i += extra
            ln += 1
            out += b[i:i + ln]
            i += ln
            continue
        if kind == 1:
            ln = ((t >> 2) & 7) + 4
            off = ((t >> 5) << 8) | b[i]
            i += 1
        elif kind == 2:
            ln = (t >> 2) + 1
            off = int.from_bytes(b[i:i + 2], 'little')
            i += 2
        else:
            ln = (t >> 2) + 1
            off = int.from_bytes(b[i:i + 4], 'little')
            i += 4
        if off == 0 or off > len(out):
            raise ValueError('snappy offset')
        for _ in range(ln):
            out.append(out[-off])
        if len(out) > n:
            raise ValueError('snappy overflow')
    if len(out) != n:
        raise ValueError('snappy length')
    return bytes(out)


def log_entries(data):
    i, parts = 0, b''
    while i + 7 <= len(data):
        left = 32768 - (i % 32768)
        if left < 7:
            i += left
            continue
        ln, typ = struct.unpack_from('<HB', data, i + 4)
        chunk = data[i + 7:i + 7 + ln]
        i += 7 + ln
        if typ == 0:
            continue
        if typ in (1, 2):
            parts = chunk
        else:
            parts += chunk
        if typ not in (1, 4) or len(parts) < 12:
            continue
        seq, count = struct.unpack_from('<QI', parts, 0)
        j = 12
        try:
            for k in range(count):
                tag = parts[j]
                j += 1
                kl, j = varint(parts, j)
                key = parts[j:j + kl]
                j += kl
                if tag == 1:
                    vl, j = varint(parts, j)
                    val = parts[j:j + vl]
                    j += vl
                    yield seq + k, False, key, val
                else:
                    yield seq + k, True, key, b''
        except IndexError:
            pass
        parts = b''


def block(data, off, size):
    raw, comp = data[off:off + size], data[off + size]
    if comp == 1:
        raw = snappy(raw)
    elif comp != 0:
        raise ValueError(f'compression {comp}')
    restarts = struct.unpack_from('<I', raw, len(raw) - 4)[0]
    end = len(raw) - 4 - 4 * restarts
    i, key = 0, b''
    while i < end:
        shared, i = varint(raw, i)
        own, i = varint(raw, i)
        vl, i = varint(raw, i)
        key = key[:shared] + raw[i:i + own]
        i += own
        val = raw[i:i + vl]
        i += vl
        yield key, val


def table_entries(data):
    foot = data[-48:]
    j = 0
    _, j = varint(foot, j)
    _, j = varint(foot, j)
    off, j = varint(foot, j)
    size, j = varint(foot, j)
    for _, handle in block(data, off, size):
        o, k = varint(handle, 0)
        s, k = varint(handle, k)
        for ikey, val in block(data, o, s):
            tail = struct.unpack('<Q', ikey[-8:])[0]
            yield tail >> 8, (tail & 0xff) == 0, ikey[:-8], val


def unwrapped(value):
    """A value as stored, plus what a snappy-compressed part of it (IndexedDB's wrapper) unpacks to."""
    yield value
    for start in range(0, min(24, len(value))):
        try:
            out = snappy(value[start:])
        except Exception:  # noqa: BLE001 - most offsets are not a snappy stream
            continue
        if len(out) > 8:
            yield out


def forms(needle):
    return [needle.encode('utf-8'), needle.encode('utf-16-le'), needle.encode('utf-16-be')]


def holds(blob, enc):
    return any(f in blob for f in enc)


def category(rel):
    r = rel.replace('\\', '/')
    if '/app_webview/' in r and '/Local Storage/' in r:
        return 'localStorage'
    if '/Session Storage' in r:
        return 'sessionStorage'
    if '/IndexedDB/' in r:
        return 'IndexedDB'
    if '/CacheStorage/' in r:
        return 'CacheStorage'
    if '/Service Worker/' in r:
        return 'ServiceWorker'
    if '/HTTP Cache/' in r:
        return 'HTTPCache'
    if '/shared_prefs/' in r:
        return 'prefs:' + r.rsplit('/', 1)[1]
    if r.endswith('/Cookies') or r.endswith('/Cookies-journal'):
        return 'cookies'
    if '/cache/capture/' in r:
        return 'capture'
    if '/media/0/' in r:
        return 'externalFiles'
    m = re.search(re.escape(PKG) + r'/(.+)', r)
    parts = m.group(1).split('/') if m else r.split('/')
    return '/'.join(parts[:3])


def short(rel):
    return rel.split(PKG + '/', 1)[-1]


def sha(b):
    return hashlib.sha256(b).hexdigest()[:12]


def analyse(tgz, needles, work):
    dst = Path(tempfile.mkdtemp(dir=work))
    with tarfile.open(tgz) as tar:
        for member in tar.getmembers():
            if member.isfile():
                tar.extract(member, dst, filter='data')
    files = sorted(p for p in dst.rglob('*') if p.is_file())
    ldb_dirs = sorted({p.parent for p in files if p.suffix in ('.log', '.ldb', '.sst') and (p.parent / 'CURRENT').exists()})
    enc = {name: forms(value) for name, value in needles.items() if value}
    found = {name: {'live': set(), 'phys': set()} for name in enc}
    out = {'localStorage': {}, 'idb': {}, 'prefs': {}, 'records': {}, 'targets': {}, 'files': [], 'problems': [], 'idbDirs': []}
    for folder in ldb_dirs:
        rel = folder.relative_to(dst).as_posix()
        cat = category('/' + rel + '/x')
        live = {}
        for f in sorted(folder.iterdir()):
            if f.suffix not in ('.log', '.ldb', '.sst'):
                continue
            data = f.read_bytes()
            try:
                for seq, dead, key, val in (log_entries(data) if f.suffix == '.log' else table_entries(data)):
                    for name, e in enc.items():
                        if holds(key, e) or holds(val, e):
                            found[name]['phys'].add(f'{cat} | {short(f.relative_to(dst).as_posix())} (entry)')
                    if key not in live or seq >= live[key][0]:
                        live[key] = (seq, dead, val)
            except Exception as error:  # noqa: BLE001 - reported, not swallowed
                out['problems'].append(f'{short(f.relative_to(dst).as_posix())}: {error!r}')
        for key, (_, dead, val) in sorted(live.items()):
            if dead:
                continue
            label = ''
            if cat == 'localStorage':
                m = re.match(rb'_(https?://[^\x00]+)\x00[\x00\x01](.*)$', key, re.S)
                if m:
                    origin = m.group(1).decode('latin-1')
                    name_of = m.group(2).decode('latin-1', 'replace')
                    label = f'{origin} key {name_of}'
                    out['localStorage'].setdefault(origin, {})[name_of] = sha(val)
                else:
                    label = 'meta ' + ''.join(chr(c) if 32 <= c < 127 else '.' for c in key[:60])
            elif cat == 'IndexedDB':
                wide = (key.decode('utf-16-be', 'ignore') + ' ' + key[1:].decode('utf-16-be', 'ignore'))
                names = re.findall(r'(?:chat-out|take|todos|beleg|snapshot)[:\w\-.]*', wide)
                label = f'{rel.rsplit("/", 1)[-1]} {" ".join(names[:2])}'.strip()
                out['idb'].setdefault(rel.rsplit('/', 1)[-1], {})[sha(key)] = sha(val)
            else:
                label = short(rel)
            blobs = list(unwrapped(val)) if cat == 'IndexedDB' else [val]
            for name, e in enc.items():
                if holds(key, e) or any(holds(b, e) for b in blobs):
                    found[name]['live'].add(f'{cat} | {label}')
    for f in files:
        rel = f.relative_to(dst).as_posix()
        in_ldb = f.parent in ldb_dirs
        data = f.read_bytes()
        cat = category('/' + rel)
        for name, e in enc.items():
            if holds(data, e) or holds(rel.encode(), e):
                found[name]['phys'].add(f'{cat} | {short(rel)}')
                if not in_ldb:
                    found[name]['live'].add(f'{cat} | {short(rel)}')
        if '/shared_prefs/' in '/' + rel:
            try:
                root = ElementTree.fromstring(data)
                out['prefs'][f.name] = sorted(n.get('name') for n in root)
                for n in root:
                    if f.name == 'companies.xml' and n.get('name') == 'list':
                        for row in json.loads(n.text or '[]'):
                            out['records'][str(int(row.get('port', 0)))] = sha(json.dumps(row, sort_keys=True).encode())
                    if f.name == 'companies.xml' and n.get('name') in ('current', 'next'):
                        out['records'][n.get('name')] = n.text
                    if f.name == 'todo_button.xml' and n.get('name', '').startswith('target'):
                        out['targets'][sha(n.get('name').encode())] = sha((n.text or '').encode())
            except Exception as error:  # noqa: BLE001
                out['problems'].append(f'{short(rel)}: {error!r}')
        if ('/cache/capture/' in rel or '/shared_prefs/' in rel or '/media/0/' in rel):
            out['files'].append(f'{short(rel)} ({len(data)} B)')
    out['idbDirs'] = sorted({p.name for p in dst.rglob('*.indexeddb.*') if p.is_dir()})
    out['fileCount'] = len(files)
    out['needles'] = {n: {k: sorted(v)[:20] for k, v in views.items()} for n, views in found.items()}
    return out


def main():
    needles_path, out_path, specs = sys.argv[1], sys.argv[2], sys.argv[3:]
    needles = json.loads(Path(needles_path).read_text('utf-8'))
    work = Path(needles_path).parent
    result = {'needleNames': sorted(needles), 'dumps': {}}
    for spec in specs:
        tag, path = spec.split('=', 1)
        result['dumps'][tag] = analyse(path, needles, work)
    Path(out_path).write_text(json.dumps(result, indent=1), 'utf-8')


main()
