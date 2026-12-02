"""Offline pre-check of everything the TestFlight workflow needs, before any macOS build minute is spent.

Reads the nine Actions secrets from the environment, checks their form, the upload key, the distribution certificate with its
private key, and the three App Store profiles (Apple's signature, then team, bundle ID, certificate, entitlements, expiry).
Nothing is sent anywhere, no secret value is printed, and only the signed profiles touch a private temporary folder.

usage: testflight_material.py [--scope all|signing] [--openssl PATH]     (signing: without the App Store Connect upload key)
"""
import argparse
import base64
import os
import re
from collections import namedtuple
from datetime import datetime, timezone

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID

from testflight_profile_validation import APPLE_ROOT_FILE, APPLE_ROOT_SHA256, BUNDLES, signed_profile, validate_profile

P12 = "IOS_DISTRIBUTION_P12_BASE64"
PASSWORD = "IOS_DISTRIBUTION_P12_PASSWORD"
P8 = "ASC_KEY_P8_BASE64"
# same order as BUNDLES
PROFILES = ("IOS_APP_PROFILE_BASE64", "IOS_WIDGET_PROFILE_BASE64", "IOS_SHARE_PROFILE_BASE64")
SIGNING = ("APPLE_TEAM_ID", P12, PASSWORD, *PROFILES)
UPLOAD = ("ASC_KEY_ID", "ASC_ISSUER_ID", P8)
REQUIRED = ("APPLE_TEAM_ID", *UPLOAD, P12, PASSWORD, *PROFILES)
FORMATS = {
    "APPLE_TEAM_ID": r"[A-Z0-9]{10}",
    "ASC_KEY_ID": r"[A-Z0-9]{10}",
    "ASC_ISSUER_ID": r"[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}",
}
MAX_DECODED = 1_000_000

Identity = namedtuple("Identity", "key cert")
Profile = namedtuple("Profile", "bundle name uuid data")
Signing = namedtuple("Signing", "team identity profiles")


class InvalidMaterial(ValueError):
    """Contains static diagnostic text, never user-provided values."""


def check_present(env, names):
    missing = [name for name in names if not env.get(name)]
    if missing:
        raise InvalidMaterial("Missing Actions secrets: " + ", ".join(missing))
    for name in names:
        if name in FORMATS and not re.fullmatch(FORMATS[name], env[name]):
            raise InvalidMaterial("Invalid format: " + name)


def decoded(env, name):
    try:
        # `base64` wraps its output on some systems: line breaks and spaces are not part of the value.
        data = base64.b64decode("".join(env[name].split()), validate=True)
    except ValueError:
        raise InvalidMaterial("Invalid base64: " + name) from None
    if not data:
        raise InvalidMaterial("Empty decoded input: " + name)
    if len(data) > MAX_DECODED:
        raise InvalidMaterial("Decoded input is implausibly large: " + name)
    return data


def check_upload_key(env):
    pem = decoded(env, P8)
    try:
        upload_key = serialization.load_pem_private_key(pem, password=None)
    except (TypeError, ValueError):
        raise InvalidMaterial("ASC key is not an unencrypted PEM private key") from None
    if not isinstance(upload_key, ec.EllipticCurvePrivateKey) or not isinstance(upload_key.curve, ec.SECP256R1):
        raise InvalidMaterial("ASC key must be P-256")


def check_identity(env, now=None):
    p12 = decoded(env, P12)
    if any(c in env[PASSWORD] for c in "\0\r\n"):
        raise InvalidMaterial("Invalid p12 password format")
    try:
        key, cert, _ = pkcs12.load_key_and_certificates(p12, env[PASSWORD].encode())
    except (TypeError, ValueError):
        raise InvalidMaterial("Cannot open distribution p12 with the supplied password") from None
    if key is None or cert is None:
        raise InvalidMaterial("Distribution p12 needs both certificate and private key")
    cn = cert.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    ou = cert.subject.get_attributes_for_oid(NameOID.ORGANIZATIONAL_UNIT_NAME)
    now = now or datetime.now(timezone.utc)
    if len(cn) != 1 or not cn[0].value.startswith("Apple Distribution:"):
        raise InvalidMaterial("Signing certificate is not Apple Distribution")
    if len(ou) != 1 or ou[0].value != env["APPLE_TEAM_ID"]:
        raise InvalidMaterial("Signing certificate does not match the configured team")
    if not cert.not_valid_before_utc <= now < cert.not_valid_after_utc:
        raise InvalidMaterial("Signing certificate is outside its validity period")
    der = serialization.Encoding.DER
    fmt = serialization.PublicFormat.SubjectPublicKeyInfo
    if key.public_key().public_bytes(der, fmt) != cert.public_key().public_bytes(der, fmt):
        raise InvalidMaterial("Private key does not match the signing certificate")
    return Identity(key, cert)


def validate_inputs(env, now=None):
    """Form of all nine inputs, upload key and distribution identity (profiles are only decoded). Returns the certificate DER."""
    check_present(env, REQUIRED)
    for name in PROFILES:
        decoded(env, name)
    check_upload_key(env)
    return check_identity(env, now).cert.public_bytes(serialization.Encoding.DER)


def validate_signing(env, root_file=APPLE_ROOT_FILE, openssl=None, now=None, pinned_sha256=APPLE_ROOT_SHA256):
    """The signing material of one build: identity and the three authenticated profiles that belong to it."""
    check_present(env, SIGNING)
    identity = check_identity(env, now)
    cert_der = identity.cert.public_bytes(serialization.Encoding.DER)
    profiles = []
    for name, bundle in zip(PROFILES, BUNDLES):
        data = decoded(env, name)
        try:
            content = signed_profile(data, root_file, openssl, pinned_sha256)
            uuid = validate_profile(content, env["APPLE_TEAM_ID"], bundle, cert_der, now)
        except ValueError as exc:  # the reasons are static texts of testflight_profile_validation
            raise InvalidMaterial(f"{name}: {exc}") from None
        profiles.append(Profile(bundle, content["Name"], uuid, data))
    if len({p.uuid.lower() for p in profiles}) != 3 or len({p.name for p in profiles}) != 3:
        raise InvalidMaterial("The three profiles need three different names and UUIDs")
    return Signing(env["APPLE_TEAM_ID"], identity, tuple(profiles))


def validate_all(env, **options):
    check_present(env, REQUIRED)
    check_upload_key(env)
    return validate_signing(env, **options)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--scope", choices=("all", "signing"), default="all")
    parser.add_argument("--openssl", help="OpenSSL 3 binary (default: $OPENSSL_BIN, else openssl)")
    args = parser.parse_args(argv)
    try:
        (validate_all if args.scope == "all" else validate_signing)(os.environ, openssl=args.openssl)
    except InvalidMaterial as exc:
        print(f"::error::{exc}")
        return 1
    except Exception:
        print("::error::Signing input validation failed")
        return 1
    print(f"Signing material check passed (scope {args.scope}): distribution identity and three Apple-signed profiles fit")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
