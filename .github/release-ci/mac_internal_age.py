"""One-off Mac QA staging only. No package code is executed here.
Install on clean runners, seal on the secretless builder, prepare on the
verified signer, decrypt in its own approved step, extract outside key scope.
"""
import hashlib
import io
import os
from pathlib import Path
import platform
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

# Official v1.4.0 release archive SHA-256, then age and age-keygen binary hashes.
PINS = {
    'arm64': ('4df1e454ac5385da12332df159e74c1c834cd59aac80dc084d0dcac3a9ce4876',
              '07af3c9eb6db71ff3a59ab89a08fa7af08bd80bbf4d8295b1c5fe0a61de2dc81',
              '950cb06b5860ead929d6723d71e9aa126ff6a70f49ed3c7084a1e416dd78f152'),
    'x86_64': ('1e85787809b37cd1917f67029f47f47ee9c9940545beb1f60e08ee5feac3fade',
               '25b244c6fca260dd487b6374b735cee50846462a2c8a9c15c476decd275bfca4',
               '04e7d38c1e22b31e8fb869c24e459bf2b73df09f4922cd7f6bb9a182be73113b'),
}
PUBLIC = Path(__file__).with_name('mac-internal-836f74bdf.agepub')
PUBLIC_SHA = '6f5771975055c98dbaf20b59421020fcb08e216411f5015b7beb1c8fd96b65b8'
LIMIT = 2 * 1024**3
MEMBER = 'autark-staging.zip.age'
HEADER = b'age-encryption.org/v1\n-> mlkem768x25519 '
BINS = ('age', 'age-keygen')


def require(ok):
    if not ok:
        raise ValueError('invalid Mac QA handoff')


def recipient():
    raw = PUBLIC.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == PUBLIC_SHA)
    require(re.fullmatch(rb'age1pq1[a-z0-9]{1952}\n', raw))
    return raw[:-1].decode('ascii')


def digest(path, limit=LIMIT):
    st = path.lstat()
    require(stat.S_ISREG(st.st_mode) and 0 < st.st_size <= limit)
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024**2), b''):
            h.update(chunk)
    return h.hexdigest()


def install(root, arch):
    dest = root / 'mac-internal-age'
    dest.mkdir(mode=0o700)
    suffix = {'arm64': 'arm64', 'x86_64': 'amd64'}[arch]
    url = f'https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-darwin-{suffix}.tar.gz'
    with urllib.request.urlopen(url, timeout=60) as stream:
        raw = stream.read(64 * 1024**2 + 1)
    require(hashlib.sha256(raw).hexdigest() == PINS[arch][0])
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:gz') as archive:
        for name in BINS:
            member = archive.getmember('age/' + name)
            require(member.isfile() and 0 < member.size <= 32 * 1024**2)
            with archive.extractfile(member) as src, (dest / name).open('xb') as out:
                shutil.copyfileobj(src, out)
            (dest / name).chmod(0o500)
    tools(root, arch)
    recipient()


def tools(root, arch):
    paths = tuple(root / 'mac-internal-age' / name for name in BINS)
    for path, expected in zip(paths, PINS[arch][1:]):
        require(digest(path, 32 * 1024**2) == expected)
    return paths


def invoke(cmd, **kwargs):
    # No identity, workflow tokens, dynamic loader or plugin search path in child env.
    subprocess.run(cmd, check=True, stderr=subprocess.DEVNULL, env={'PATH': '/usr/bin:/bin'},
                   timeout=300, **kwargs)


def output(name, value):
    require(not set('\r\n').intersection(str(value)))
    with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as out:
        print(f'{name}={value}', file=out)


def seal(root, arch):
    age, _ = tools(root, arch)
    source = root / 'autark-staging.zip'
    require(stat.S_ISREG(source.lstat().st_mode) and 0 < source.stat().st_size < LIMIT)
    dest = root / 'mac-sealed'
    dest.mkdir(mode=0o700)
    with tempfile.TemporaryDirectory(dir=root) as folder:
        # Keep the original extractor's exact one-member wrapper contract.
        wrapper = Path(folder) / 'wrapper.zip'
        with zipfile.ZipFile(wrapper, 'x', compression=zipfile.ZIP_STORED) as z:
            z.write(source, 'autark-staging.zip')
        wrapper_sha = digest(wrapper)
        partial = Path(folder) / 'sealed.partial'
        with partial.open('xb') as out:
            invoke([age, '-e', '-r', recipient(), wrapper], stdout=out, stdin=subprocess.DEVNULL)
        with partial.open('rb') as f:
            require(f.read(len(HEADER)) == HEADER and partial.stat().st_size <= LIMIT)
        partial.rename(dest / MEMBER)
        output('wrapper_sha256', wrapper_sha)


def prepare(root):
    # Only the caller's independently retained, authenticated Actions ZIP is accepted.
    archive = Path(os.environ['VERIFIED_ARCHIVE'])
    parent = archive.parent.resolve(strict=True)
    require(parent.parent == root and parent.name.startswith('mac-verified-')
            and archive.name == 'archive.zip' and parent.stat().st_uid == os.getuid()
            and stat.S_IMODE(parent.stat().st_mode) == 0o700)
    require(digest(archive) == os.environ['UPLOAD_DIGEST'])
    with zipfile.ZipFile(archive) as z:
        member, = z.infolist()
        require(member.orig_filename == MEMBER and member.filename == MEMBER
                and stat.S_IFMT(member.external_attr >> 16) in (0, stat.S_IFREG)
                and member.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                and not member.flag_bits & 1 and len(HEADER) < member.file_size <= LIMIT)
        dest = root / 'mac-cipher'
        dest.mkdir(mode=0o700)
        with z.open(member) as src, (dest / MEMBER).open('xb') as out:
            header = src.read(len(HEADER))
            require(header == HEADER)
            out.write(header)
            shutil.copyfileobj(src, out)
            require(out.tell() == member.file_size)
    output('cipher_sha256', digest(dest / MEMBER))


def decrypt(root, arch):
    identity = os.environ.pop('MAC_QA_UNSIGNED_AGE_IDENTITY_836F74BDF').encode('ascii')
    require(re.fullmatch(rb'AGE-SECRET-KEY-PQ-1[A-Z0-9]{58}', identity))
    key = identity + b'\n'
    age, keygen = tools(root, arch)
    cipher = root / 'mac-cipher' / MEMBER
    expected = os.environ['WRAPPER_SHA256']
    require(re.fullmatch('[a-f0-9]{64}', expected) and digest(cipher) == os.environ['CIPHER_SHA256'])
    derived = subprocess.run([keygen, '-y'], input=key, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, env={'PATH': '/usr/bin:/bin'},
                             timeout=10, check=True).stdout
    require(derived == recipient().encode('ascii') + b'\n')
    private = Path(tempfile.mkdtemp(prefix='mac-clear-', dir=root))
    try:
        # age may emit partial plaintext before final authentication; never consume it.
        wrapper = private / 'wrapper.zip'
        with wrapper.open('xb') as out:
            invoke([age, '-d', '-i', '-', cipher], input=key, stdout=out)
        require(digest(wrapper) == expected)
        output('verified_wrapper', wrapper)
    except BaseException:
        shutil.rmtree(private)
        raise


def main():
    os.umask(0o077)
    require(sys.platform == 'darwin' and len(sys.argv) == 2)
    root = Path(os.environ['RUNNER_TEMP']).resolve(strict=True)
    arch = platform.machine()
    if sys.argv[1] == 'prepare':
        prepare(root)
    else:
        {'install': install, 'seal': seal, 'decrypt': decrypt}[sys.argv[1]](root, arch)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit('Mac QA encrypted transfer refused')
