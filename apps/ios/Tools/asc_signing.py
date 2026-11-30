#!/usr/bin/env python3
"""Signing for the TestFlight workflow WITHOUT a registered device: an Apple Distribution certificate and three App Store provisioning
profiles, all made through the App Store Connect API (nothing of this needs a device; Xcode's automatic archive does, because it
archives with a development profile).

prepare: makes a key and a CSR, asks for a DISTRIBUTION certificate (/v1/certificates), makes sure the three bundle IDs exist with
         the capabilities App Groups (all) and Push (app) (/v1/bundleIds, /v1/bundleIdCapabilities), creates one IOS_APP_STORE profile
         per bundle ID (/v1/profiles), checks that each profile really carries the App Group (and Push for the app), writes
         <out>/signing.p12 (+ its password), <out>/profiles/*.mobileprovision and <out>/state.json.
cleanup: revokes the certificate and deletes the profiles that `prepare` made (state.json). Run with `if: always()`.

What the API cannot do: create the App Group itself and assign it to an App ID ("App Groups" > "Configure" on developer.apple.com is
website only). If a profile lacks the group, `prepare` stops and says exactly that (apps/ios/SIGNING.md, step 4).

usage: asc_signing.py prepare|cleanup --key-file AuthKey_X.p8 --key-id X --issuer-id UUID --out DIR [--tag TAG] [--dry-run]
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import secrets
import sys
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import asc_preflight as pre  # noqa: E402  (token, ApiError, explain)

GROUP = "group.com.teydralab.autark"
BUNDLES = [  # (bundle ID, App Store Connect name, capabilities, short name used in the profile name)
    ("com.teydralab.autark", "Autark", ["APP_GROUPS", "PUSH_NOTIFICATIONS"], "app"),
    ("com.teydralab.autark.widgets", "Autark Widgets", ["APP_GROUPS"], "widgets"),
    ("com.teydralab.autark.share", "Autark Share", ["APP_GROUPS"], "share"),
]
# Xcode setting name per target (PRODUCT_NAME), see Tools/archive-release.sh
SETTING = {"app": "AUTARK_PROFILE_Autark", "widgets": "AUTARK_PROFILE_AutarkWidgets", "share": "AUTARK_PROFILE_AutarkShare"}


def api(token: str, method: str, path: str, params: dict | None = None, body: dict | None = None) -> dict:
    import urllib.parse
    url = pre.API + path + ("?" + urllib.parse.urlencode(params) if params else "")
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": "Bearer " + token, "Accept": "application/json", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            raw = response.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as error:
        raise pre.ApiError(error.code, error.read().decode("utf-8", "replace")) from None


def new_csr(common_name: str):
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    csr = (x509.CertificateSigningRequestBuilder()
           .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)]))
           .sign(key, hashes.SHA256()))
    return key, csr.public_bytes(serialization.Encoding.PEM).decode("ascii")


def make_p12(key, cert_der: bytes, password: str) -> bytes:
    """A PKCS#12 that macOS's `security import` reads on every runner image: SHA-1 MAC and 3DES, not OpenSSL 3's defaults."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.serialization import pkcs12
    cert = x509.load_der_x509_certificate(cert_der)
    encryption = (serialization.PrivateFormat.PKCS12.encryption_builder()
                  .kdf_rounds(50000)
                  .key_cert_algorithm(pkcs12.PBES.PBESv1SHA1And3KeyTripleDESCBC)
                  .hmac_hash(hashes.SHA1())
                  .build(password.encode()))
    return pkcs12.serialize_key_and_certificates(b"Autark CI", key, cert, None, encryption)


def profile_text(profile_der: bytes) -> str:
    """The plist inside a .mobileprovision (CMS-wrapped, the plist stays readable text)."""
    start = profile_der.find(b"<?xml")
    end = profile_der.rfind(b"</plist>")
    return profile_der[start:end + 8].decode("utf-8", "replace") if start >= 0 and end > start else ""


def ensure_bundle_id(call, identifier: str, name: str, capabilities: list[str], log) -> str:
    found = call("GET", "/v1/bundleIds", {"filter[identifier]": identifier, "filter[platform]": "IOS", "limit": "200"}).get("data", [])
    bundle = next((b for b in found if b.get("attributes", {}).get("identifier") == identifier), None)
    if bundle is None:
        bundle = call("POST", "/v1/bundleIds", None, {"data": {"type": "bundleIds", "attributes": {
            "identifier": identifier, "name": name, "platform": "IOS"}}})["data"]
        log(f"bundle ID {identifier}: created")
    else:
        log(f"bundle ID {identifier}: exists")
    have = {c.get("attributes", {}).get("capabilityType")
            for c in call("GET", f"/v1/bundleIds/{bundle['id']}/bundleIdCapabilities", {"limit": "200"}).get("data", [])}
    for capability in capabilities:
        if capability in have:
            continue
        call("POST", "/v1/bundleIdCapabilities", None, {"data": {"type": "bundleIdCapabilities",
             "attributes": {"capabilityType": capability},
             "relationships": {"bundleId": {"data": {"type": "bundleIds", "id": bundle["id"]}}}}})
        log(f"  capability {capability}: enabled")
    return bundle["id"]


def prepare(call, out_dir: str, tag: str, log) -> dict:
    from cryptography.hazmat.primitives import serialization  # noqa: F401  (fail early when missing)
    os.makedirs(os.path.join(out_dir, "profiles"), exist_ok=True)
    state: dict = {"certificate": None, "profiles": []}
    state_path = os.path.join(out_dir, "state.json")

    def save():
        with open(state_path, "w", encoding="utf-8") as handle:
            json.dump(state, handle)

    existing = call("GET", "/v1/certificates", {"filter[certificateType]": "DISTRIBUTION", "limit": "200"}).get("data", [])
    log(f"distribution certificates already in the account: {len(existing)}")
    if len(existing) >= 3:
        raise SystemExit("::error::the account already has 3 distribution certificates (Apple's limit). Revoke an unused one under "
                         "Certificates, Identifiers & Profiles > Certificates, then start again.")

    key, csr_pem = new_csr(f"Autark CI {tag}")
    cert = call("POST", "/v1/certificates", None, {"data": {"type": "certificates", "attributes": {
        "certificateType": "DISTRIBUTION", "csrContent": csr_pem}}})["data"]
    state["certificate"] = cert["id"]
    save()
    log(f"distribution certificate made: {cert['id']} ({cert['attributes'].get('name')})")
    password = secrets.token_hex(16)
    with open(os.path.join(out_dir, "signing.p12"), "wb") as handle:
        handle.write(make_p12(key, base64.b64decode(cert["attributes"]["certificateContent"]), password))
    with open(os.path.join(out_dir, "signing.p12.password"), "w", encoding="ascii") as handle:
        handle.write(password)

    settings: dict[str, str] = {}
    problems: list[str] = []
    for identifier, name, capabilities, short in BUNDLES:
        bundle_id = ensure_bundle_id(call, identifier, name, capabilities, log)
        profile_name = f"Autark CI {tag} {short}"
        profile = call("POST", "/v1/profiles", None, {"data": {"type": "profiles",
            "attributes": {"name": profile_name, "profileType": "IOS_APP_STORE"},
            "relationships": {"bundleId": {"data": {"type": "bundleIds", "id": bundle_id}},
                              "certificates": {"data": [{"type": "certificates", "id": cert["id"]}]}}}})["data"]
        state["profiles"].append(profile["id"])
        save()
        content = base64.b64decode(profile["attributes"]["profileContent"])
        text = profile_text(content)
        path = os.path.join(out_dir, "profiles", f"{profile['attributes'].get('uuid', profile['id'])}.mobileprovision")
        with open(path, "wb") as handle:
            handle.write(content)
        has_group = GROUP in text
        has_push = "aps-environment" in text
        log(f"profile {profile_name}: App Group {'yes' if has_group else 'NO'}, Push {'yes' if has_push else 'no'}")
        if not has_group:
            problems.append(f"{identifier}: the profile has no App Group. On developer.apple.com > Identifiers, open the App ID, "
                            f"tick App Groups > Configure and select {GROUP} (the group itself: Identifiers > + > App Groups). "
                            "The API cannot assign it (apps/ios/SIGNING.md step 4).")
        if short == "app" and "PUSH_NOTIFICATIONS" in capabilities and not has_push:
            problems.append(f"{identifier}: the profile has no Push (aps-environment). Enable Push Notifications on the App ID.")
        settings[SETTING[short]] = profile_name
    state["settings"] = settings
    save()
    if problems:
        raise SystemExit("::error::" + " | ".join(problems))
    return state


def cleanup(call, out_dir: str, log) -> None:
    path = os.path.join(out_dir, "state.json")
    if not os.path.exists(path):
        log("nothing to clean up")
        return
    with open(path, encoding="utf-8") as handle:
        state = json.load(handle)
    for profile_id in state.get("profiles", []):
        try:
            call("DELETE", f"/v1/profiles/{profile_id}")
            log(f"profile {profile_id} deleted")
        except pre.ApiError as error:
            log(f"profile {profile_id} not deleted: {error}")
    if state.get("certificate"):
        try:
            call("DELETE", f"/v1/certificates/{state['certificate']}")
            log(f"certificate {state['certificate']} revoked (builds already uploaded stay valid: Apple re-signs them)")
        except pre.ApiError as error:
            log(f"certificate {state['certificate']} not revoked: {error}")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("command", choices=["prepare", "cleanup"])
    parser.add_argument("--key-file", required=True)
    parser.add_argument("--key-id", required=True)
    parser.add_argument("--issuer-id", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--tag", default="")
    parser.add_argument("--github-env", default="", help="file the AUTARK_PROFILE_* settings are appended to (GITHUB_ENV)")
    args = parser.parse_args(argv)

    with open(args.key_file, "rb") as handle:
        token = pre.make_token(handle.read(), args.key_id, args.issuer_id)

    def call(method, path, params=None, body=None):
        try:
            return api(token, method, path, params, body)
        except pre.ApiError as error:
            raise SystemExit("::error::" + pre.explain(error) + f" [{method} {path}]") from None

    log = print
    if args.command == "cleanup":
        cleanup(call, args.out, log)
        return 0
    tag = args.tag or secrets.token_hex(3)
    state = prepare(call, args.out, tag, log)
    if args.github_env:
        with open(args.github_env, "a", encoding="utf-8") as handle:
            for name, value in state["settings"].items():
                handle.write(f"{name}={value}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
