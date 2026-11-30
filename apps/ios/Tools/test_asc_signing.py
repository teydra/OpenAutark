#!/usr/bin/env python3
"""Offline test of asc_signing.py against a fake App Store Connect API: the whole `prepare` and `cleanup` flow, with a real CSR, a
self-signed stand-in for Apple's certificate and a real PKCS#12 that is read back. Needs `cryptography`.
Run: python3 apps/ios/Tools/test_asc_signing.py"""
import base64
import datetime
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import asc_signing as s  # noqa: E402

try:
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.hazmat.primitives.serialization import pkcs12
    from cryptography.x509.oid import NameOID
except ImportError:  # pragma: no cover
    x509 = None


class FakeApple:
    def __init__(self, group_in_profiles=True, certificates=0):
        self.calls = []
        self.group = group_in_profiles
        self.certs = [{"id": f"old{i}"} for i in range(certificates)]
        self.bundles = {}
        self.caps = {}
        self.next = 0

    def new_id(self):
        self.next += 1
        return f"id{self.next}"

    def __call__(self, method, path, params=None, body=None):
        self.calls.append((method, path))
        if (method, path) == ("GET", "/v1/certificates"):
            return {"data": self.certs}
        if (method, path) == ("POST", "/v1/certificates"):
            csr = x509.load_pem_x509_csr(body["data"]["attributes"]["csrContent"].encode())
            name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Apple Distribution: Test (ABCDE12345)")])
            now = datetime.datetime(2026, 11, 28, tzinfo=datetime.timezone.utc)
            cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(csr.public_key())
                    .serial_number(1).not_valid_before(now).not_valid_after(now + datetime.timedelta(days=365))
                    .sign(rsa.generate_private_key(65537, 2048), hashes.SHA256()))
            return {"data": {"id": "cert1", "attributes": {"name": "Apple Distribution: Test",
                    "certificateContent": base64.b64encode(cert.public_bytes(serialization.Encoding.DER)).decode()}}}
        if (method, path) == ("GET", "/v1/bundleIds"):
            ident = params["filter[identifier]"]
            return {"data": [self.bundles[ident]] if ident in self.bundles else []}
        if (method, path) == ("POST", "/v1/bundleIds"):
            attrs = body["data"]["attributes"]
            bundle = {"id": self.new_id(), "attributes": {"identifier": attrs["identifier"]}}
            self.bundles[attrs["identifier"]] = bundle
            return {"data": bundle}
        if method == "GET" and path.endswith("/bundleIdCapabilities"):
            return {"data": [{"attributes": {"capabilityType": c}} for c in self.caps.get(path.split("/")[3], [])]}
        if (method, path) == ("POST", "/v1/bundleIdCapabilities"):
            self.caps.setdefault(body["data"]["relationships"]["bundleId"]["data"]["id"], []).append(body["data"]["attributes"]["capabilityType"])
            return {"data": {}}
        if (method, path) == ("POST", "/v1/profiles"):
            text = "<?xml version='1.0'?><plist><dict><key>Entitlements</key><dict>"
            if self.group:
                text += "<key>com.apple.security.application-groups</key><array><string>group.com.teydralab.autark</string></array>"
            text += "<key>aps-environment</key><string>production</string></dict></dict></plist>"
            blob = b"\x30\x82cms-header" + text.encode() + b"cms-trailer"
            pid = self.new_id()
            return {"data": {"id": pid, "attributes": {"uuid": "uuid-" + pid, "profileContent": base64.b64encode(blob).decode()}}}
        if method == "DELETE":
            return {}
        raise AssertionError((method, path))


@unittest.skipIf(x509 is None, "cryptography not installed")
class Signing(unittest.TestCase):
    def test_prepare_then_cleanup(self):
        api = FakeApple()
        with tempfile.TemporaryDirectory() as out:
            state = s.prepare(api, out, "t1", lambda *_: None)
            self.assertEqual(state["settings"], {"AUTARK_PROFILE_Autark": "Autark CI t1 app",
                                                 "AUTARK_PROFILE_AutarkWidgets": "Autark CI t1 widgets",
                                                 "AUTARK_PROFILE_AutarkShare": "Autark CI t1 share"})
            self.assertEqual(len(os.listdir(os.path.join(out, "profiles"))), 3)
            password = open(os.path.join(out, "signing.p12.password"), encoding="ascii").read()
            key, cert, _ = pkcs12.load_key_and_certificates(open(os.path.join(out, "signing.p12"), "rb").read(), password.encode())
            self.assertIsNotNone(key)
            self.assertIn("Apple Distribution", cert.subject.rfc4514_string())
            self.assertEqual(sorted(api.caps[api.bundles["com.teydralab.autark"]["id"]]), ["APP_GROUPS", "PUSH_NOTIFICATIONS"])
            self.assertEqual(api.caps[api.bundles["com.teydralab.autark.share"]["id"]], ["APP_GROUPS"])
            api.calls.clear()
            s.cleanup(api, out, lambda *_: None)
            self.assertEqual(sorted(api.calls), sorted([("DELETE", "/v1/profiles/id2"), ("DELETE", "/v1/profiles/id4"),
                                                         ("DELETE", "/v1/profiles/id6"), ("DELETE", "/v1/certificates/cert1")]))

    def test_a_profile_without_the_app_group_stops_with_the_portal_step(self):
        api = FakeApple(group_in_profiles=False)
        with tempfile.TemporaryDirectory() as out:
            with self.assertRaises(SystemExit) as caught:
                s.prepare(api, out, "t2", lambda *_: None)
            self.assertIn("App Groups", str(caught.exception))
            self.assertIn("group.com.teydralab.autark", str(caught.exception))
            state = json.load(open(os.path.join(out, "state.json")))
            self.assertEqual(state["certificate"], "cert1")  # so that cleanup still revokes it
            self.assertEqual(len(state["profiles"]), 3)

    def test_certificate_limit(self):
        with tempfile.TemporaryDirectory() as out:
            with self.assertRaises(SystemExit) as caught:
                s.prepare(FakeApple(certificates=3), out, "t3", lambda *_: None)
            self.assertIn("3 distribution certificates", str(caught.exception))

    def test_cleanup_without_state(self):
        with tempfile.TemporaryDirectory() as out:
            s.cleanup(FakeApple(), out, lambda *_: None)


if __name__ == "__main__":
    unittest.main(verbosity=2)
