#!/usr/bin/env python3
"""Offline test of asc_preflight.py: argparse, the JWT shape (with a throw-away P-256 key) and the preflight logic against a fake API.
Run: python3 apps/ios/Tools/test_asc_preflight.py   (the token test needs `cryptography` and is skipped without it)"""
import base64
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import asc_preflight as p  # noqa: E402


def fake_api(apps=True, builds=(), devices=0):
    def get(path, params):
        if path == "/v1/apps":
            data = [{"id": "6000000001", "attributes": {"bundleId": "com.teydralab.autark", "name": "Autark", "sku": "autark-ios"}}] if apps else []
            return {"data": data}
        if path == "/v1/devices":
            return {"data": [{"id": str(i)} for i in range(devices)]}
        if path == "/v1/bundleIds":
            return {"data": []}
        if path == "/v1/builds":
            return {"data": [{"attributes": {"version": str(v)}} for v in builds]}
        raise AssertionError(path)
    return get


class Preflight(unittest.TestCase):
    def test_no_device_is_not_an_error(self):
        outputs, errors, notes = p.preflight(fake_api(devices=0), "com.teydralab.autark", "")
        self.assertEqual(errors, [])
        self.assertEqual(outputs, {"app_id": "6000000001", "build_number": "1"})
        self.assertTrue(any("registered iOS devices: 0" in n for n in notes))

    def test_next_build_number(self):
        outputs, errors, _ = p.preflight(fake_api(builds=[3, 7, 5]), "com.teydralab.autark", "")
        self.assertEqual((errors, outputs["build_number"]), ([], "8"))

    def test_explicit_build_number_must_be_higher(self):
        _, errors, _ = p.preflight(fake_api(builds=[7]), "com.teydralab.autark", "7")
        self.assertEqual(len(errors), 1)
        outputs, errors, _ = p.preflight(fake_api(builds=[7]), "com.teydralab.autark", "12")
        self.assertEqual((errors, outputs["build_number"]), ([], "12"))

    def test_missing_app_record(self):
        _, errors, _ = p.preflight(fake_api(apps=False), "com.teydralab.autark", "")
        self.assertEqual(len(errors), 1)
        self.assertIn("app record", errors[0])


class Token(unittest.TestCase):
    def test_jwt_shape(self):
        try:
            from cryptography.hazmat.primitives import serialization
            from cryptography.hazmat.primitives.asymmetric import ec
        except ImportError:
            self.skipTest("cryptography not installed")
        key = ec.generate_private_key(ec.SECP256R1())
        pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
        token = p.make_token(pem, "ABC123DEFG", "11111111-2222-3333-4444-555555555555", now=1_800_000_000)
        head, body, sig = token.split(".")

        def pad(s):
            return s + "=" * (-len(s) % 4)

        self.assertEqual(json.loads(base64.urlsafe_b64decode(pad(head))), {"alg": "ES256", "kid": "ABC123DEFG", "typ": "JWT"})
        payload = json.loads(base64.urlsafe_b64decode(pad(body)))
        self.assertEqual((payload["iss"], payload["aud"], payload["exp"] - payload["iat"]),
                         ("11111111-2222-3333-4444-555555555555", "appstoreconnect-v1", 900))
        self.assertEqual(len(base64.urlsafe_b64decode(pad(sig))), 64)


class Cli(unittest.TestCase):
    def test_the_device_flag_is_gone(self):
        with self.assertRaises(SystemExit):
            p.main(["--key-file", "x", "--key-id", "x", "--issuer-id", "x", "--bundle-id", "x", "--allow-no-device"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
