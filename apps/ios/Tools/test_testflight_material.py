"""Offline tests of the pre-check with synthetic material. The profile cases need OpenSSL 3.
Run: python3 apps/ios/Tools/test_testflight_material.py"""
import io
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path

import testflight_fixtures as fx
from testflight_material import (InvalidMaterial, PROFILES, REQUIRED, SIGNING, main, validate_all, validate_inputs,
                                 validate_signing)

TOOL = str(Path(__file__).with_name("testflight_material.py"))


class MaterialTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.material = fx.Material()

    def setUp(self):
        self.env = dict(self.material.env)
        self.wrong = "sensitive-test-canary-14FF"

    def secrets(self):
        return [self.env[name] for name in REQUIRED if name != "APPLE_TEAM_ID"] + [self.wrong]

    def run_tool(self, env, *args):
        clean = {k: v for k, v in os.environ.items() if k not in REQUIRED}
        return subprocess.run([sys.executable, TOOL, *args], env=clean | env, capture_output=True, text=True, check=False)

    def test_matches_identity(self):
        self.assertEqual(validate_inputs(self.env), self.material.cert_der)

    def test_wrapped_base64_is_accepted(self):
        value = self.env["IOS_DISTRIBUTION_P12_BASE64"]
        wrapped = "\n".join(value[i:i + 76] for i in range(0, len(value), 76)) + "\n"
        validate_inputs(self.env | {"IOS_DISTRIBUTION_P12_BASE64": wrapped})

    def test_every_missing_secret_names_only_the_input(self):
        for name in REQUIRED:
            with self.subTest(name=name), self.assertRaisesRegex(InvalidMaterial, f"^Missing Actions secrets: {name}$"):
                validate_inputs({k: v for k, v in self.env.items() if k != name})

    def test_bad_formats_and_base64(self):
        for name, value in [("APPLE_TEAM_ID", "short"), ("ASC_KEY_ID", "../../etc/x"), ("ASC_ISSUER_ID", "x"),
                            ("ASC_KEY_P8_BASE64", "%%%"), (PROFILES[1], "%%%"), ("IOS_DISTRIBUTION_P12_BASE64", "aGVsbG8=")]:
            with self.subTest(name=name), self.assertRaises(InvalidMaterial) as caught:
                validate_inputs(self.env | {name: value})
            self.assertNotIn(value, str(caught.exception))

    def test_team_mismatch(self):
        with self.assertRaisesRegex(InvalidMaterial, "does not match the configured team"):
            validate_inputs(self.env | {"APPLE_TEAM_ID": "9876543210"})

    def test_expired_certificate(self):
        future = datetime.now(timezone.utc) + timedelta(days=31)
        with self.assertRaisesRegex(InvalidMaterial, "outside its validity period"):
            validate_inputs(self.env, future)

    def test_signing_scope_needs_no_upload_key(self):
        only = {name: self.env[name] for name in SIGNING}
        with self.assertRaisesRegex(InvalidMaterial, "Missing Actions secrets: ASC_KEY_ID"):
            validate_all(only)

    def test_cli_failure_does_not_echo_secrets(self):
        result = self.run_tool(self.env | {"IOS_DISTRIBUTION_P12_PASSWORD": self.wrong})
        self.assertEqual(result.returncode, 1)
        self.assertIn("Cannot open distribution p12", result.stdout)
        self.assertEqual(result.stderr, "")
        for value in self.secrets():
            self.assertNotIn(value, result.stdout + result.stderr)

    def test_cli_without_any_secret_fails(self):
        result = self.run_tool({})
        self.assertEqual(result.returncode, 1)
        self.assertIn("Missing Actions secrets: " + ", ".join(REQUIRED), result.stdout)


@unittest.skipUnless(fx.openssl_available(), "needs OpenSSL 3 (set OPENSSL_BIN)")
class ProfileMaterialTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.material = fx.Material()

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name, "root.pem")
        root.write_bytes(self.material.chain.root_pem())
        self.options = {"root_file": root, "pinned_sha256": self.material.chain.pin}

    def refused(self, env, pattern):
        with self.assertRaisesRegex(InvalidMaterial, pattern) as caught:
            validate_all(env, **self.options)
        for name in REQUIRED:
            if name != "APPLE_TEAM_ID" and env.get(name):
                self.assertNotIn(env[name], str(caught.exception))

    def test_complete_material(self):
        signing = validate_all(self.material.env, **self.options)
        self.assertEqual([p.name for p in signing.profiles], [p["Name"] for p in self.material.profiles])
        self.assertEqual([p.uuid for p in signing.profiles], [p["UUID"] for p in self.material.profiles])
        validate_signing({k: self.material.env[k] for k in SIGNING}, **self.options)

    def test_default_trust_refuses_synthetic_profiles(self):
        with self.assertRaisesRegex(InvalidMaterial, "IOS_APP_PROFILE_BASE64: signature verification"):
            validate_all(self.material.env)

    def test_unsigned_profile(self):
        env = self.material.env | {PROFILES[2]: fx.b64(b"synthetic profile, not authenticated")}
        self.refused(env, "IOS_SHARE_PROFILE_BASE64: signature verification")

    def test_profiles_in_the_wrong_secrets(self):
        env = self.material.env
        swapped = env | {PROFILES[1]: env[PROFILES[2]], PROFILES[2]: env[PROFILES[1]]}
        self.refused(swapped, "IOS_WIDGET_PROFILE_BASE64: wrong application identifier")

    def test_profile_of_another_certificate(self):
        _, other = fx.distribution_identity()
        from cryptography.hazmat.primitives.serialization import Encoding
        env = self.material.changed(0, DeveloperCertificates=[other.public_bytes(Encoding.DER)])
        self.refused(env, "IOS_APP_PROFILE_BASE64: certificate does not match profile")

    def test_expired_profile(self):
        env = self.material.changed(1, ExpirationDate=datetime(2020, 1, 1))
        self.refused(env, "IOS_WIDGET_PROFILE_BASE64: expired profile")

    def test_development_profile(self):
        self.refused(self.material.changed(2, ProvisionedDevices=["x"]), "not an App Store profile")

    def test_duplicate_names(self):
        env = self.material.changed(2, Name=self.material.profiles[1]["Name"])
        self.refused(env, "three different names and UUIDs")

    def test_cli_with_synthetic_profiles_fails_against_apple_root_without_values(self):
        out = io.StringIO()
        saved = dict(os.environ)
        try:
            os.environ.update(self.material.env)
            with redirect_stdout(out):
                self.assertEqual(main([]), 1)
        finally:
            os.environ.clear()
            os.environ.update(saved)
        self.assertEqual(out.getvalue().strip(), "::error::IOS_APP_PROFILE_BASE64: signature verification against the Apple Root CA failed")


if __name__ == "__main__":
    unittest.main()
