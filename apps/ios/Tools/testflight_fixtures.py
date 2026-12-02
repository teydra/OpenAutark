"""Synthetic signing material for the offline tests: throw-away keys, a chain that only looks like Apple's, CMS-signed
profiles. Nothing here is valid at Apple; the tests pin the synthetic root instead of the Apple Root CA."""
import base64
import copy
import os
import plistlib
import shutil
import subprocess
from datetime import datetime, timedelta, timezone

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.hazmat.primitives.serialization import pkcs7, pkcs12
from cryptography.x509.oid import NameOID

from testflight_material import PROFILES
from testflight_profile_validation import BUNDLES, GROUP, SIGNER_CN, SIGNER_ISSUER_CN, SIGNER_ORG

TEAM = "ABCDEFGHIJ"
PASSWORD = "synthetic-canary-47AD"


def openssl_available():
    binary = os.environ.get("OPENSSL_BIN") or shutil.which("openssl")
    if not binary:
        return False
    try:
        return subprocess.run([binary, "version"], capture_output=True, timeout=20).stdout.startswith(b"OpenSSL 3.")
    except OSError:
        return False


def b64(data):
    return base64.b64encode(data).decode("ascii")


def name(common_name, org=None, unit=None):
    parts = [x509.NameAttribute(NameOID.COMMON_NAME, common_name)]
    if org:
        parts.append(x509.NameAttribute(NameOID.ORGANIZATION_NAME, org))
    if unit:
        parts.append(x509.NameAttribute(NameOID.ORGANIZATIONAL_UNIT_NAME, unit))
    return x509.Name(parts)


def certificate(subject, key, issuer=None, issuer_key=None, ca=False, start=-1, end=30):
    now = datetime.now(timezone.utc)
    builder = (x509.CertificateBuilder().subject_name(subject).issuer_name(issuer or subject)
               .public_key(key.public_key()).serial_number(x509.random_serial_number())
               .not_valid_before(now + timedelta(days=start)).not_valid_after(now + timedelta(days=end))
               .add_extension(x509.BasicConstraints(ca=ca, path_length=None), critical=True)
               .add_extension(x509.KeyUsage(digital_signature=not ca, content_commitment=False, key_encipherment=False,
                                            data_encipherment=False, key_agreement=False, key_cert_sign=ca,
                                            crl_sign=ca, encipher_only=False, decipher_only=False), critical=True))
    return builder.sign(issuer_key or key, hashes.SHA256())


def rsa_key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


class Chain:
    """root -> intermediate -> profile signer, with Apple's names."""

    def __init__(self):
        self.root_key, self.mid_key, self.signer_key = rsa_key(), rsa_key(), rsa_key()
        self.root = certificate(name("Synthetic Root"), self.root_key, ca=True, start=-30, end=60)
        self.mid = certificate(name(SIGNER_ISSUER_CN, SIGNER_ORG), self.mid_key, self.root.subject, self.root_key,
                               ca=True, start=-30, end=60)
        self.signer = self.leaf(SIGNER_CN, SIGNER_ORG)
        self.pin = self.root.fingerprint(hashes.SHA256()).hex()

    def leaf(self, common_name, org, **validity):
        return certificate(name(common_name, org), self.signer_key, self.mid.subject, self.mid_key, **validity)

    def root_pem(self):
        return self.root.public_bytes(serialization.Encoding.PEM)

    def sign(self, content, signer=None, key=None):
        return (pkcs7.PKCS7SignatureBuilder().set_data(content)
                .add_signer(signer or self.signer, key or self.signer_key, hashes.SHA256())
                .add_certificate(self.mid)
                .sign(serialization.Encoding.DER, [pkcs7.PKCS7Options.Binary]))


def distribution_identity(team=TEAM):
    key = rsa_key()
    subject = name("Apple Distribution: Synthetic", unit=team)
    return key, certificate(subject, key)


def profile_dict(bundle, cert_der, number, team=TEAM):
    entitlements = {
        "application-identifier": f"{team}.{bundle}",
        "com.apple.developer.team-identifier": team,
        "com.apple.security.application-groups": [GROUP],
        "get-task-allow": False,
    }
    if bundle == BUNDLES[0]:
        entitlements["aps-environment"] = "production"
    return {
        "Name": f"Autark Synthetic Store {number}",
        "UUID": f"00000000-0000-4000-8000-00000000000{number}",
        "Platform": ["iOS"],
        "ExpirationDate": (datetime.now(timezone.utc) + timedelta(days=10)).replace(tzinfo=None, microsecond=0),
        "TeamIdentifier": [team],
        "DeveloperCertificates": [cert_der],
        "Entitlements": entitlements,
    }


class Material:
    """A complete, consistent set of the nine secrets."""

    def __init__(self):
        self.chain = Chain()
        self.key, self.cert = distribution_identity()
        self.cert_der = self.cert.public_bytes(serialization.Encoding.DER)
        upload = ec.generate_private_key(ec.SECP256R1())
        self.profiles = [profile_dict(bundle, self.cert_der, i + 1) for i, bundle in enumerate(BUNDLES)]
        self.env = {
            "APPLE_TEAM_ID": TEAM,
            "ASC_KEY_ID": "1234567890",
            "ASC_ISSUER_ID": "00000000-0000-0000-0000-111111111111",
            "ASC_KEY_P8_BASE64": b64(upload.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                                          serialization.NoEncryption())),
            "IOS_DISTRIBUTION_P12_PASSWORD": PASSWORD,
            "IOS_DISTRIBUTION_P12_BASE64": b64(pkcs12.serialize_key_and_certificates(
                None, self.key, self.cert, None, serialization.BestAvailableEncryption(PASSWORD.encode()))),
        }
        for secret, profile in zip(PROFILES, self.profiles):
            self.env[secret] = b64(self.signed(profile))

    def signed(self, profile):
        return self.chain.sign(plistlib.dumps(profile))

    def changed(self, index, **changes):
        """The env with one profile re-signed after changing top-level keys."""
        profile = copy.deepcopy(self.profiles[index])
        profile.update(changes)
        return self.env | {PROFILES[index]: b64(self.signed(profile))}
