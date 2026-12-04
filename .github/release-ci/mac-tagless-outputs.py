"""Signed outputs of one tagless Mac staging run: update ZIP, DMG, checksum list, feed metadata.

Pure standard library and secret-free: it runs after mac-ci-sign.sh, never executes the app and never
imports product or dependency code. Inputs are the final signed, notarized and stapled bytes; nothing
here changes them. Files get one run-bound prefix, so a second run can never collide with or replace
the files of an earlier one, and the feed references the very names under which they are stored.

  build SIGN_OUT RELEASE_DIR   SIGN_OUT holds exactly Autark.dmg and autark-mac-universal.zip
                               (written by mac-ci-sign.sh with MAC_TAGLESS_OUTPUTS=1)
"""
import base64
import datetime
import hashlib
import os
import plistlib
import re
import shutil
import stat
import sys
import zipfile

SHA = re.compile(r'^[0-9a-f]{40}$')
VERSION = re.compile(r'^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$')
POSITIVE = re.compile(r'^[1-9][0-9]*$')
SIGN_DMG = 'Autark.dmg'
SIGN_ZIP = 'autark-mac-universal.zip'
KINDS = ('autark-mac-universal.zip', 'autark-mac-universal.dmg', 'SHA256SUMS-mac.txt', 'latest-mac.yml')
APP = 'Autark.app/'
MAX_BYTES = 2 * 1024 * 1024 * 1024
MAX_ENTRIES = 100000
RELEASE_DATE = re.compile(r"^releaseDate: '(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)'$", re.MULTILINE)


class Refused(ValueError):
    pass


def require(ok, message):
    if not ok:
        raise Refused(message)


def prefix(run_id, attempt, product_sha):
    require(POSITIVE.fullmatch(str(run_id)) and POSITIVE.fullmatch(str(attempt)) and SHA.fullmatch(product_sha or ''),
            'invalid run context')
    return 'mac-signed-%s-%s-%s-' % (run_id, attempt, product_sha)


def names(pre):
    return {kind: pre + kind for kind in KINDS}


def hash_file(path):
    """(size, sha256 hex, sha512 base64) of a regular file, streamed; symlinks are refused."""
    info = os.lstat(path)
    require(stat.S_ISREG(info.st_mode), 'not a regular file')
    s256, s512, size = hashlib.sha256(), hashlib.sha512(), 0
    with open(path, 'rb') as data:
        for block in iter(lambda: data.read(1024 * 1024), b''):
            size += len(block)
            require(size <= MAX_BYTES, 'file too large')
            s256.update(block)
            s512.update(block)
    require(size > 0, 'empty file')
    return size, s256.hexdigest(), base64.b64encode(s512.digest()).decode('ascii')


def render_sums(entries):
    """entries: [(name, sha256_hex)] in file order."""
    return ''.join('%s  %s\n' % (digest, name) for name, digest in entries)


def render_feed(version, files, release_date):
    """electron-builder's latest-mac.yml shape. files: [(name, sha512_b64, size)], first one is the ZIP."""
    require(VERSION.fullmatch(version), 'invalid version')
    lines = ['version: ' + version, 'files:']
    for name, sha512, size in files:
        lines += ['  - url: ' + name, '    sha512: ' + sha512, '    size: %d' % size]
    lines += ['path: ' + files[0][0], 'sha512: ' + files[0][1], "releaseDate: '%s'" % release_date]
    return '\n'.join(lines) + '\n'


def now_stamp(now=None):
    now = now or datetime.datetime.now(datetime.timezone.utc)
    return now.astimezone(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.') + '%03dZ' % (now.microsecond // 1000)


def check_zip(path, version):
    """The update ZIP must be one signed, stapled Autark.app of the pinned version; no other content."""
    require(zipfile.is_zipfile(path), 'update ZIP is not a ZIP')
    with zipfile.ZipFile(path) as z:
        infos = z.infolist()
        require(0 < len(infos) <= MAX_ENTRIES, 'unexpected entry count')
        seen = set()
        for info in infos:
            name = info.filename
            parts = name.rstrip('/').split('/')
            require(name.startswith(APP) and '\\' not in name and '\x00' not in name and not name.startswith('/')
                    and not any(p in ('', '.', '..') for p in parts), 'unexpected path in the update ZIP')
            seen.add(name)
        # Signature, notarization ticket (stapled) and the executable must be inside the bundle.
        for needed in ('Autark.app/Contents/Info.plist', 'Autark.app/Contents/_CodeSignature/CodeResources',
                       'Autark.app/Contents/CodeResources', 'Autark.app/Contents/MacOS/Autark'):
            require(needed in seen, 'update ZIP is not a signed and stapled app: ' + needed)
        plist = plistlib.loads(z.read('Autark.app/Contents/Info.plist'))
        require(plist.get('CFBundleShortVersionString') == version, 'update ZIP has another app version')


def check_dmg(path):
    """Cheap structural check; the signature, notarization and Gatekeeper checks ran in mac-ci-sign.sh."""
    size = os.lstat(path).st_size
    require(stat.S_ISREG(os.lstat(path).st_mode) and 1024 < size <= MAX_BYTES, 'DMG size out of range')
    with open(path, 'rb') as data:
        data.seek(-512, os.SEEK_END)
        require(data.read(4) == b'koly', 'DMG trailer missing')


def build(sign_out, release_dir, pre, version, now=None):
    """Copy the final bytes under run-bound names and write checksum list and feed. Returns details."""
    require(VERSION.fullmatch(version), 'invalid version')
    require(sorted(os.listdir(sign_out)) == sorted((SIGN_DMG, SIGN_ZIP)), 'unexpected signing output')
    source_zip, source_dmg = os.path.join(sign_out, SIGN_ZIP), os.path.join(sign_out, SIGN_DMG)
    check_zip(source_zip, version)
    check_dmg(source_dmg)
    target = names(pre)
    os.makedirs(release_dir, mode=0o700)
    details = {}
    for source, kind in ((source_zip, KINDS[0]), (source_dmg, KINDS[1])):
        destination = os.path.join(release_dir, target[kind])
        with open(source, 'rb') as src, open(destination, 'xb') as dst:
            shutil.copyfileobj(src, dst, 1024 * 1024)
        before = hash_file(source)
        require(hash_file(destination) == before, 'copy differs from the signed bytes')
        details[kind] = before
    files = [(target[k], details[k][2], details[k][0]) for k in KINDS[:2]]
    with open(os.path.join(release_dir, target['SHA256SUMS-mac.txt']), 'x', encoding='utf-8', newline='\n') as out:
        out.write(render_sums([(target[k], details[k][1]) for k in KINDS[:2]]))
    with open(os.path.join(release_dir, target['latest-mac.yml']), 'x', encoding='utf-8', newline='\n') as out:
        out.write(render_feed(version, files, now_stamp(now)))
    return details


def main(argv, env):
    require(len(argv) == 4 and argv[1] == 'build', 'usage: build SIGN_OUT RELEASE_DIR')
    pre = prefix(env.get('GITHUB_RUN_ID', ''), env.get('GITHUB_RUN_ATTEMPT', ''), env.get('PINNED_PRODUCT_SHA', ''))
    build(argv[2], argv[3], pre, env.get('PINNED_VERSION', ''))
    print('MAC-HANDOFF-LOCAL-OUTPUTS-OK')


if __name__ == '__main__':
    try:
        main(sys.argv, os.environ)
    except Refused:
        print('MAC-HANDOFF-LOCAL-OUTPUTS-REFUSED', file=sys.stderr)
        sys.exit(1)
    except Exception:
        print('MAC-HANDOFF-LOCAL-OUTPUTS-FAILED', file=sys.stderr)
        sys.exit(1)
