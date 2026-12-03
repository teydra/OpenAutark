"""Secret-free macOS signer staging. Run on macOS, before importing credentials.

Usage: python3 mac_verified_extract.py PRIVATE_DIR/archive.zip SHA256
PRIVATE_DIR must be a freshly created mode-0700 directory under RUNNER_TEMP,
owned exclusively by this user; archive.zip is already independently verified.
Creates RUNNER_TEMP/mac-ci-sign/Autark.app once, without executing payloads.
__MACOSX metadata is deliberately rejected: electron-builder's ZIP must not
contain it. ZIP64 is supported. Limits may need raising for future releases.
"""
import hashlib
import os
import re
import shutil
import stat
import sys
import tempfile
import unicodedata
import zipfile
from pathlib import Path

MAX_OUTER = 4 * 1024**3
MAX_TOTAL = 8 * 1024**3
MAX_ENTRIES = 100000
MAX_LINK = 4096


def fail(message):
    raise ValueError(message)


def key(parts):
    return tuple(unicodedata.normalize('NFD', p).casefold() for p in parts)


def parts_of(name):
    if not name or '\\' in name or '\x00' in name or name.startswith('/'):
        fail('invalid archive path')
    parts = name.rstrip('/').split('/')
    if any(p in ('', '.', '..') or ':' in p for p in parts):
        fail('invalid archive path component')
    if parts[0] != 'Autark.app':
        fail('unexpected top-level path')
    return tuple(parts)


def link_target(parts, raw):
    try:
        target = raw.decode('utf-8')
    except UnicodeDecodeError:
        fail('invalid symlink encoding')
    if not target or target.startswith('/') or '\\' in target or '\x00' in target or ':' in target:
        fail('invalid symlink target')
    path = list(parts[:-1])
    for component in target.split('/'):
        if component in ('', '.'):
            continue
        if component == '..':
            if len(path) <= 1:
                fail('symlink escapes app')
            path.pop()
        else:
            path.append(component)
    return target


def inspect(z):
    infos = z.infolist()
    if not infos or len(infos) > MAX_ENTRIES:
        fail('invalid entry count')
    nodes = {}
    entries = []
    total = 0
    for info in infos:
        p = parts_of(info.filename)
        k = key(p)
        if k in nodes:
            fail('duplicate or colliding path')
        mode = info.external_attr >> 16
        kind = stat.S_IFMT(mode)
        if info.is_dir():
            if kind not in (0, stat.S_IFDIR): fail('invalid directory type')
            typ = 'dir'
        elif kind == stat.S_IFLNK:
            typ = 'link'
        elif kind in (0, stat.S_IFREG):
            typ = 'file'
        else:
            fail('special file')
        if len(p) == 1 and typ != 'dir': fail('app root is not a directory')
        total += info.file_size
        if total > MAX_TOTAL: fail('uncompressed size limit')
        if typ == 'link':
            if info.file_size > MAX_LINK: fail('symlink too long')
            target = link_target(p, z.read(info))
        else:
            target = None
        nodes[k] = (typ, p)
        entries.append((info, p, typ, target, mode))
    # Include implicit directories in collision checking, including spelling.
    implicit = {}
    for _, p, _, _, _ in entries:
        for n in range(1, len(p)):
            prefix = p[:n]
            k = key(prefix)
            if k in nodes and (nodes[k][0] != 'dir' or nodes[k][1] != prefix):
                fail('non-directory or colliding ancestor')
            if k in implicit and implicit[k] != prefix:
                fail('colliding implicit directory')
            implicit[k] = prefix
    return entries


def run(archive, expected):
    if os.name != 'posix': fail('requires a POSIX host')
    if not re.fullmatch(r'[0-9a-fA-F]{64}', expected): fail('invalid SHA-256')
    temp = Path(os.environ['RUNNER_TEMP']).resolve(strict=True)
    archive = Path(archive)
    private = archive.parent.resolve(strict=True)
    if private.parent != temp or private == temp: fail('archive must be in private RUNNER_TEMP child')
    st = private.stat()
    if st.st_uid != os.getuid() or stat.S_IMODE(st.st_mode) != 0o700: fail('private directory must be owned and mode 0700')
    output = temp / 'mac-ci-sign'
    flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0)
    fd = os.open(archive, flags)
    try:
        with os.fdopen(fd, 'rb') as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode): fail('archive is not regular')
            h = hashlib.sha256()
            for block in iter(lambda: f.read(1024 * 1024), b''): h.update(block)
            if h.hexdigest() != expected.lower(): fail('archive hash mismatch')
            f.seek(0)
            with zipfile.ZipFile(f) as outer:
                infos = outer.infolist()
                if len(infos) != 1 or infos[0].filename != 'autark-staging.zip' or infos[0].is_dir(): fail('unexpected outer archive')
                mode = infos[0].external_attr >> 16
                if stat.S_IFMT(mode) not in (0, stat.S_IFREG): fail('outer member is not regular')
                if infos[0].file_size > MAX_OUTER: fail('outer size limit')
                with tempfile.TemporaryFile(dir=private) as inner:
                    with outer.open(infos[0]) as source:
                        shutil.copyfileobj(source, inner, 1024 * 1024)
                    inner.seek(0)
                    with zipfile.ZipFile(inner) as z:
                        entries = inspect(z)
                        output.mkdir(mode=0o700)  # exclusive; never remove a preexisting tree
                        try:
                            (output / 'Autark.app').mkdir()
                            for info, p, typ, target, mode in sorted(entries, key=lambda x: len(x[1])):
                                dest = output.joinpath(*p)
                                if typ == 'dir':
                                    dest.mkdir(parents=True, exist_ok=True)
                                elif typ == 'link':
                                    dest.parent.mkdir(parents=True, exist_ok=True)
                                    os.symlink(target, dest)
                                else:
                                    dest.parent.mkdir(parents=True, exist_ok=True)
                                    with z.open(info) as src, open(dest, 'xb') as dst:
                                        shutil.copyfileobj(src, dst, 1024 * 1024)
                                    os.chmod(dest, 0o755 if mode & 0o111 else 0o644)
                            app = (output / 'Autark.app').resolve(strict=True)
                            # Recheck the fully resolved chain after construction, before
                            # any consumer can traverse links. No write followed a link:
                            # inspect() prohibited explicit or implicit link ancestors.
                            for _, parts, typ, _, _ in entries:
                                if typ == 'link':
                                    resolved = output.joinpath(*parts).resolve(strict=True)
                                    if not resolved.is_relative_to(app):
                                        fail('resolved symlink escapes app')
                            info = app / 'Contents' / 'Info.plist'
                            executable = app / 'Contents' / 'MacOS' / 'Autark'
                            if not stat.S_ISREG(info.lstat().st_mode):
                                fail('missing regular Info.plist')
                            binary_mode = executable.lstat().st_mode
                            if not stat.S_ISREG(binary_mode) or not binary_mode & stat.S_IXUSR:
                                fail('missing regular executable Autark')
                        except BaseException:
                            shutil.rmtree(output)
                            raise
    except BaseException:
        raise


if __name__ == '__main__':
    try:
        if sys.platform != 'darwin': fail('requires macOS')
        if len(sys.argv) != 3: fail('expected archive and SHA-256')
        run(sys.argv[1], sys.argv[2])
    except (ValueError, OSError, zipfile.BadZipFile, RuntimeError) as exc:
        print('staging refused:', exc, file=sys.stderr)
        sys.exit(1)
