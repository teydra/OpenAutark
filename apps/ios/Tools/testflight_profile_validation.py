"""Offline validation of App Store provisioning profiles: Apple's signature first, the signed content second.

A .mobileprovision is a CMS (PKCS#7) signature around a property list. `signed_profile` verifies that signature with OpenSSL 3
against one trust anchor only, the Apple Root CA whose SHA-256 fingerprint is pinned below, requires Apple's profile signer, and
returns the plist that was signed. `validate_profile` then checks that the content fits this team, bundle and certificate.
Revocation is not checked (no network). Nothing here prints or returns secret values in errors.
"""
import os
import plistlib
import re
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.x509.oid import NameOID

BUNDLES = ('com.teydralab.autark', 'com.teydralab.autark.widgets', 'com.teydralab.autark.share')
GROUP = 'group.com.teydralab.autark'

# "Apple Root CA" (RSA, valid to 09.02.2035), fingerprint as Apple publishes it in its list of root certificates
# (support.apple.com/105116). The certificate itself is public and lies next to this file.
APPLE_ROOT_SHA256 = 'b0b1730ecbc7ff4505142c49f1295e6eda6bcaed7e2c68c5be91b5a11001f024'
APPLE_ROOT_FILE = Path(__file__).with_name('apple_root_ca.pem')
# Any certificate below the Apple Root can make a signature that chains correctly (every developer has one), so the signer and
# its issuer must be Apple's provisioning profile signer.
SIGNER_CN = 'Apple iPhone OS Provisioning Profile Signing'
SIGNER_ISSUER_CN = 'Apple iPhone Certification Authority'
SIGNER_ORG = 'Apple Inc.'

UUID_RE = re.compile(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}')
# The name goes into an xcodebuild build setting, ExportOptions.plist and GITHUB_ENV: one plain line, no quoting needed.
NAME_RE = re.compile(r'[A-Za-z0-9](?:[A-Za-z0-9 ._()-]{0,98}[A-Za-z0-9._()-])?')


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def _openssl(binary, *args):
    # OpenSSL gets none of the caller's secrets, and no OPENSSL_* or SSL_CERT_* setting that could widen what it trusts.
    env = {name: os.environ[name] for name in ('PATH', 'HOME', 'TMPDIR', 'SYSTEMROOT') if name in os.environ}
    try:
        return subprocess.run([binary, *args], capture_output=True, timeout=60, check=False, env=env)
    except (OSError, subprocess.TimeoutExpired):
        raise ValueError('OpenSSL could not be run') from None


def _single(name, oid):
    values = name.get_attributes_for_oid(oid)
    return values[0].value if len(values) == 1 else None


def signed_profile(profile_der, root_file=APPLE_ROOT_FILE, openssl=None, pinned_sha256=APPLE_ROOT_SHA256):
    """Return the plist of a profile only if Apple's profile signer signed exactly these bytes. Fails closed.

    `pinned_sha256` is a parameter for the tests' synthetic chain; no command line or environment variable changes it.
    """
    openssl = openssl or os.environ.get('OPENSSL_BIN') or 'openssl'
    try:
        roots = x509.load_pem_x509_certificates(Path(root_file).read_bytes())
    except (OSError, ValueError):
        raise ValueError('trust anchor file cannot be read') from None
    require(len(roots) == 1 and roots[0].fingerprint(hashes.SHA256()).hex() == pinned_sha256,
            'trust anchor is not the pinned Apple Root CA')
    # LibreSSL (macOS /usr/bin/openssl) has no -no-CAstore: it could trust more than the one anchor, so it is refused.
    require(_openssl(openssl, 'version').stdout.startswith(b'OpenSSL 3.'), 'OpenSSL 3 is required')
    with tempfile.TemporaryDirectory(prefix='autark-profile-') as folder:
        folder = Path(folder)
        (folder / 'profile.der').write_bytes(profile_der)
        (folder / 'root.pem').write_bytes(roots[0].public_bytes(serialization.Encoding.PEM))
        result = _openssl(openssl, 'cms', '-verify', '-binary', '-inform', 'DER', '-in', str(folder / 'profile.der'),
                          '-CAfile', str(folder / 'root.pem'), '-no-CApath', '-no-CAstore', '-purpose', 'any',
                          '-signer', str(folder / 'signer.pem'), '-out', str(folder / 'content.plist'))
        require(result.returncode == 0, 'signature verification against the Apple Root CA failed')
        try:
            signers = x509.load_pem_x509_certificates((folder / 'signer.pem').read_bytes())
            content = (folder / 'content.plist').read_bytes()
        except (OSError, ValueError):
            raise ValueError('signature verification returned no signer or content') from None
    require(len(signers) == 1, 'expected exactly one signer')
    signer = signers[0]
    require(_single(signer.subject, NameOID.COMMON_NAME) == SIGNER_CN
            and _single(signer.subject, NameOID.ORGANIZATION_NAME) == SIGNER_ORG
            and _single(signer.issuer, NameOID.COMMON_NAME) == SIGNER_ISSUER_CN
            and _single(signer.issuer, NameOID.ORGANIZATION_NAME) == SIGNER_ORG,
            'not signed by the Apple provisioning profile signer')
    try:
        profile = plistlib.loads(content)
    except Exception:
        raise ValueError('signed content is not a property list') from None
    require(isinstance(profile, dict), 'signed content is not a property list dictionary')
    return profile


def validate_profile(profile, team, bundle, cert_der, now=None):
    """Fail closed on inconsistent profile content; returns the profile's UUID."""
    now = now or datetime.now(timezone.utc)
    require(bundle in BUNDLES, 'unexpected bundle')
    expiration = profile.get('ExpirationDate')
    require(isinstance(expiration, datetime), 'missing expiry')
    if expiration.tzinfo is None:
        expiration = expiration.replace(tzinfo=timezone.utc)
    require(expiration > now, 'expired profile')
    require(profile.get('TeamIdentifier') == [team], 'wrong team')
    require('iOS' in profile.get('Platform', ['iOS']), 'not an iOS profile')
    require(profile.get('ProvisionedDevices') is None and not profile.get('ProvisionsAllDevices', False), 'not an App Store profile')
    require(cert_der in profile.get('DeveloperCertificates', []), 'certificate does not match profile')
    ent = profile.get('Entitlements', {})
    require(isinstance(ent, dict), 'missing entitlements')
    require(ent.get('application-identifier') == team + '.' + bundle, 'wrong application identifier')
    require(ent.get('com.apple.developer.team-identifier') == team, 'wrong entitlement team')
    require(GROUP in ent.get('com.apple.security.application-groups', []), 'missing app group')
    require(ent.get('get-task-allow') is False, 'debug entitlement enabled or missing')
    # The app claims push for a ring (project.yml), so its profile must allow it. The extensions claim none.
    require(bundle != BUNDLES[0] or ent.get('aps-environment') == 'production',
            'the app profile does not allow Push (production): generate it again after Push is set on the App ID (SIGNING.md)')
    name, uuid = profile.get('Name'), profile.get('UUID')
    require(isinstance(name, str) and NAME_RE.fullmatch(name) is not None,
            'profile name is missing or has characters other than letters, digits, space and ._()-')
    require(isinstance(uuid, str) and UUID_RE.fullmatch(uuid) is not None, 'missing or malformed UUID')
    return uuid
