"""Offline test of testflight_signing.py with synthetic material and a fake macOS `security`. Needs OpenSSL 3.
Run: python3 apps/ios/Tools/test_testflight_signing.py"""
import os
import plistlib
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.serialization import pkcs12

import testflight_fixtures as fx
import testflight_signing as s
from testflight_material import InvalidMaterial, SIGNING

TOOLS = Path(__file__).resolve().parent


class FakeSecurity:
    """Keeps a keychain file and a search list like the real tool; `fail` names a command that fails."""

    def __init__(self, test, fingerprint, fail=None):
        self.test, self.fingerprint, self.fail = test, fingerprint, fail
        self.calls, self.search, self.passwords, self.imported = [], ["/Users/runner/Library/Keychains/login.keychain-db"], [], None

    def __call__(self, args):
        self.calls.append(list(args))
        command = args[0]
        if command == self.fail:
            raise s.SigningError(f"security {command} failed with exit code 1")
        if command == "create-keychain":
            Path(args[-1]).write_bytes(b"keychain")
            self.passwords.append(args[2])
        elif command == "import":
            password = args[args.index("-P") + 1]
            self.passwords.append(password)
            key, cert, _ = pkcs12.load_key_and_certificates(Path(args[1]).read_bytes(), password.encode())
            self.imported = (key, cert)
            if os.name == "posix":
                self.test.assertEqual(stat.S_IMODE(os.stat(args[1]).st_mode), 0o600)
        elif command == "find-identity":
            return f'  1) {self.fingerprint} "Apple Distribution: Synthetic"\n     1 valid identities found\n'
        elif command == "list-keychains":
            if "-s" in args:
                self.search = args[args.index("-s") + 1:]
            else:
                return "".join(f'    "{path}"\n' for path in self.search)
        elif command == "delete-keychain":
            Path(args[1]).unlink()
        return ""


@unittest.skipUnless(fx.openssl_available(), "needs OpenSSL 3 (set OPENSSL_BIN)")
class InstallTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.material = fx.Material()
        cls.fingerprint = cls.material.cert.fingerprint(hashes.SHA1()).hex().upper()

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name)
        self.home, self.state = self.tmp / "home", self.tmp / "runner" / "signing"
        self.github_env = self.tmp / "github_env"
        root = self.tmp / "root.pem"
        root.write_bytes(self.material.chain.root_pem())
        self.validation = {"root_file": root, "pinned_sha256": self.material.chain.pin}
        self.env = {name: self.material.env[name] for name in SIGNING}
        self.log = []

    def install(self, fake, env=None):
        s.install(env or self.env, self.state, self.github_env, self.home, run=fake, log=self.log.append, **self.validation)

    def installed(self):
        return sorted(self.home.rglob("*.mobileprovision"))

    def test_install_and_cleanup(self):
        fake = FakeSecurity(self, self.fingerprint)
        before = list(fake.search)
        self.install(fake)
        self.assertEqual([c[0] for c in fake.calls],
                         ["create-keychain", "set-keychain-settings", "unlock-keychain", "import", "set-key-partition-list",
                          "list-keychains", "list-keychains", "find-identity"])
        self.assertEqual(fake.search, [str(self.state / s.KEYCHAIN), *before])
        self.assertEqual(len(self.installed()), 6)
        self.assertEqual({p.name for p in self.installed()}, {f"{p['UUID']}.mobileprovision" for p in self.material.profiles})
        if os.name == "posix":
            self.assertEqual({stat.S_IMODE(p.stat().st_mode) for p in self.installed()}, {0o600})
            self.assertEqual(stat.S_IMODE(self.state.stat().st_mode), 0o700)
        self.assertFalse((self.state / s.P12_FILE).exists())
        self.assertEqual(fake.imported[1], self.material.cert)
        # the stored p12 password never reaches a command line
        self.assertNotIn(fx.PASSWORD, str(fake.calls))
        options = plistlib.loads((self.state / s.EXPORT_OPTIONS).read_bytes())
        self.assertEqual(options["method"], "app-store-connect")
        self.assertEqual(options["signingStyle"], "manual")
        self.assertEqual(options["destination"], "export")
        self.assertEqual(options["teamID"], fx.TEAM)
        self.assertEqual(options["provisioningProfiles"],
                         {p["Entitlements"]["application-identifier"].split(".", 1)[1]: p["Name"] for p in self.material.profiles})
        self.assertEqual(self.github_env.read_text(encoding="utf-8").splitlines(), [
            "AUTARK_PROFILE_Autark=Autark Synthetic Store 1",
            "AUTARK_PROFILE_AutarkWidgets=Autark Synthetic Store 2",
            "AUTARK_PROFILE_AutarkShare=Autark Synthetic Store 3",
            f"AUTARK_EXPORT_OPTIONS={self.state / s.EXPORT_OPTIONS}"])
        # passwords appear in the log only as mask commands
        for password in fake.passwords:
            self.assertEqual([line for line in self.log if password in line], ["::add-mask::" + password])
        self.assertNotIn(fx.PASSWORD, "\n".join(self.log))

        self.assertEqual(s.cleanup(self.state, self.home, run=fake), [])
        self.assertEqual(fake.search, before)
        self.assertEqual(self.installed(), [])
        self.assertFalse(self.state.exists())
        self.assertEqual(s.cleanup(self.state, self.home, run=fake), [])  # twice is fine

    def test_bad_material_touches_nothing(self):
        fake = FakeSecurity(self, self.fingerprint)
        for env in (self.env | {"IOS_DISTRIBUTION_P12_PASSWORD": "wrong"},
                    {k: v for k, v in self.env.items() if k != "IOS_SHARE_PROFILE_BASE64"},
                    self.env | {"IOS_SHARE_PROFILE_BASE64": fx.b64(b"unsigned")}):
            with self.assertRaises(InvalidMaterial):
                self.install(fake, env)
        self.assertEqual(fake.calls, [])
        self.assertFalse(self.state.exists())
        self.assertFalse(self.home.exists())
        self.assertFalse(self.github_env.exists())

    def test_every_failing_command_is_undone(self):
        for command in ("create-keychain", "set-keychain-settings", "unlock-keychain", "import", "set-key-partition-list",
                        "find-identity", "list-keychains"):
            with self.subTest(command=command):
                fake = FakeSecurity(self, self.fingerprint, fail=command)
                before = list(fake.search)
                with self.assertRaises(s.SigningError) as caught:
                    self.install(fake)
                for password in fake.passwords:
                    self.assertNotIn(password, str(caught.exception))
                self.assertEqual(fake.search, before)
                self.assertFalse(self.state.exists())
                self.assertEqual(self.installed(), [])
                self.assertFalse(self.github_env.exists())

    def test_untrusted_identity_stops_the_build(self):
        fake = FakeSecurity(self, "0" * 40)
        with self.assertRaisesRegex(s.SigningError, "does not accept"):
            self.install(fake)
        self.assertIn("delete-keychain", [c[0] for c in fake.calls])
        self.assertFalse(self.state.exists())

    def test_failing_delete_keychain_still_removes_the_file(self):
        fake = FakeSecurity(self, self.fingerprint)
        self.install(fake)
        fake.fail = "delete-keychain"
        self.assertEqual(s.cleanup(self.state, self.home, run=fake), [])
        self.assertFalse(self.state.exists())

    def test_failed_restore_is_reported_and_can_be_repeated(self):
        fake = FakeSecurity(self, self.fingerprint)
        self.install(fake)
        fake.fail = "list-keychains"
        self.assertEqual(s.cleanup(self.state, self.home, run=fake), ["security list-keychains failed with exit code 1"])
        self.assertEqual(self.installed(), [])
        self.assertFalse((self.state / s.KEYCHAIN).exists())
        fake.fail = None
        self.assertEqual(s.cleanup(self.state, self.home, run=fake), [])
        self.assertFalse(self.state.exists())

    def test_existing_profile_is_neither_overwritten_nor_removed(self):
        folder = s.profile_dirs(self.home)[0]
        folder.mkdir(parents=True)
        old = folder / f"{self.material.profiles[1]['UUID']}.mobileprovision"
        old.write_bytes(b"someone else's")
        with self.assertRaisesRegex(s.SigningError, "already installed"):
            self.install(FakeSecurity(self, self.fingerprint))
        self.assertEqual(self.installed(), [old])
        self.assertEqual(old.read_bytes(), b"someone else's")

    def test_existing_state_folder_is_refused(self):
        self.state.mkdir(parents=True)
        with self.assertRaisesRegex(s.SigningError, "already exists"):
            self.install(FakeSecurity(self, self.fingerprint))

    def test_cleanup_removes_only_installed_profiles(self):
        victim = self.tmp / "victim.mobileprovision"
        victim.write_bytes(b"keep")
        self.state.mkdir(parents=True)
        s.save_state(self.state, {"search_list": None, "profiles": [str(victim)]})
        problems = s.cleanup(self.state, self.home, run=FakeSecurity(self, self.fingerprint))
        self.assertEqual(len(problems), 1)
        self.assertTrue(victim.exists())


class CommandLineTest(unittest.TestCase):
    def test_cleanup_needs_only_the_standard_library(self):
        with tempfile.TemporaryDirectory() as folder:
            # -I -S: no site packages, so `cryptography` cannot be imported
            result = subprocess.run([sys.executable, "-I", "-S", str(TOOLS / "testflight_signing.py"), "cleanup",
                                     "--state-dir", str(Path(folder, "none"))], capture_output=True, text=True)
        self.assertEqual((result.returncode, result.stdout.strip(), result.stderr), (0, "signing material removed", ""))

    def test_install_failure_prints_no_secret(self):
        canary = "sensitive-test-canary-14FF"
        with tempfile.TemporaryDirectory() as folder:
            env = os.environ | {name: canary for name in SIGNING}
            result = subprocess.run([sys.executable, str(TOOLS / "testflight_signing.py"), "install", "--state-dir",
                                     str(Path(folder, "state")), "--github-env", str(Path(folder, "env"))],
                                    env=env, capture_output=True, text=True)
            self.assertEqual(os.listdir(folder), [])
        self.assertEqual(result.returncode, 1)
        self.assertIn("Invalid format: APPLE_TEAM_ID", result.stdout)
        self.assertNotIn(canary, result.stdout + result.stderr)

    def test_security_errors_carry_no_arguments(self):
        saved = os.environ.get("PATH", "")
        try:
            os.environ["PATH"] = ""
            with self.assertRaises(s.SigningError) as caught:
                s.security(["create-keychain", "-p", "secret-canary", "x"])
        finally:
            os.environ["PATH"] = saved
        self.assertNotIn("secret-canary", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
