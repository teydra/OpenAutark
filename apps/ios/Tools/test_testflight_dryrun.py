"""Runs the shell steps of testflight.yml locally, in order and with GitHub's `if: always()` rule, with synthetic material
and stand-ins for macOS (security, xcodebuild, altool, plutil, brew) and for the two network or Node steps.

It works on a throw-away copy of apps/ios in which only the trust anchor is swapped for the synthetic root. It proves the
shell logic, the order and the cleanup – NOT Apple's tools. Linux with bash and OpenSSL 3; needs cryptography and PyYAML.
Run: python3 apps/ios/Tools/test_testflight_dryrun.py"""
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml
from cryptography.hazmat.primitives import hashes

import testflight_fixtures as fx
from testflight_profile_validation import APPLE_ROOT_SHA256

TOOLS = Path(__file__).resolve().parent
ROOT = TOOLS.parents[2]
SKIPPED = ("Python for the checks", "Python and OpenSSL 3", "Show what was signed")  # pip, brew, macOS-only paths

SECURITY = '''#!/bin/bash
echo "security $1" >> "$LOG"
case "$1" in
  create-keychain) : > "${@: -1}" ;;
  delete-keychain) rm -f "$2" ;;
  find-identity) echo "  1) $FINGERPRINT \\"Apple Distribution: Synthetic\\"" ;;
  list-keychains) if [[ " $* " != *" -s "* ]]; then echo '    "/synthetic/login.keychain-db"'; fi ;;
esac
'''
XCODEBUILD = '''#!/bin/bash
if [ "$1" = -version ]; then echo "Xcode 26.3"; exit 0; fi
printf 'xcodebuild %s\\n' "$*" >> "$LOG"
if [ "${FAIL:-}" = "$1" ]; then echo "error: synthetic failure"; exit 65; fi
while [ $# -gt 0 ]; do
  if [ "$1" = -archivePath ]; then archive=$2; fi
  if [ "$1" = -exportPath ]; then mkdir -p "$2"; : > "$2/Autark.ipa"; exit 0; fi
  shift
done
mkdir -p "$archive/Products/Applications/Autark.app"
'''
XCRUN = '''#!/bin/bash
printf 'xcrun %s\\n' "$*" >> "$LOG"
key="$API_PRIVATE_KEYS_DIR/AuthKey_1234567890.p8"
[ -f "$key" ] && echo "key-mode $(stat -c %a "$key")" >> "$LOG"
case "${FAIL:-}" in
  altool-silent) echo "ERROR: synthetic failure"; exit 0 ;;
  altool-exit) echo "ERROR: synthetic failure"; exit 1 ;;
esac
echo "UPLOAD SUCCEEDED with no errors"
'''
PASSTHROUGH = "#!/bin/bash\ncat\n"
NOTHING = "#!/bin/bash\nexit 0\n"
ASC_STUB = '''import sys
out = sys.argv[sys.argv.index("--github-output") + 1]
open(out, "a").write("app_id=6000000001\\nbuild_number=7\\n")
'''


@unittest.skipUnless(sys.platform.startswith("linux") and shutil.which("bash") and fx.openssl_available(),
                     "needs Linux, bash and OpenSSL 3")
class DryRun(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.material = fx.Material()
        cls.workflow = yaml.safe_load((ROOT / ".github/workflows/testflight.yml").read_text(encoding="utf-8"))

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name)
        self.repo, self.temp, self.home, self.bin = (self.tmp / n for n in ("repo", "runner temp", "home", "bin"))
        shutil.copytree(TOOLS, self.repo / "apps/ios/Tools", ignore=shutil.ignore_patterns("__pycache__"))
        for path in (self.temp / "venv/bin", self.home, self.bin, self.repo / "apps/desktop"):
            path.mkdir(parents=True)
        (self.repo / "apps/desktop/package.json").write_text('{"version": "0.3.25"}')
        tools = self.repo / "apps/ios/Tools"
        # the only change to the code under test: trust the synthetic root
        (tools / "apple_root_ca.pem").write_bytes(self.material.chain.root_pem())
        module = tools / "testflight_profile_validation.py"
        module.write_text(module.read_text().replace(APPLE_ROOT_SHA256, self.material.chain.pin))
        (tools / "asc_preflight.py").write_text(ASC_STUB)
        (tools / "build-ui.sh").write_text("mkdir -p build/ui && : > build/ui/index.html && : > build/ui/ui.json\n")
        (tools / "verify-archive.sh").write_text('test -d "$1"\n')
        self.script(self.temp / "venv/bin/python", f'#!/bin/bash\nexec "{sys.executable}" "$@"\n')
        for name, text in [("security", SECURITY), ("xcodebuild", XCODEBUILD), ("xcrun", XCRUN), ("xcbeautify", PASSTHROUGH),
                           ("brew", NOTHING), ("xcodegen", NOTHING), ("plutil", NOTHING), ("sudo", NOTHING)]:
            self.script(self.bin / name, text)
        self.log = self.tmp / "calls.log"
        self.log.write_text("")

    def script(self, path, text):
        path.write_text(text)
        path.chmod(0o755)

    def run_workflow(self, secrets=None, fail="", inputs=None):
        """Returns (names of failed steps, names of run steps, all output)."""
        secrets = self.material.env if secrets is None else secrets
        inputs = {"build_number": "", "marketing_version": ""} | (inputs or {})
        outputs, failed, ran, log = {}, [], [], []
        base = {"PATH": f"{self.bin}:/usr/local/bin:/usr/bin:/bin", "HOME": str(self.home), "RUNNER_TEMP": str(self.temp),
                "LOG": str(self.log), "FAIL": fail, "PYTHONDONTWRITEBYTECODE": "1",
                "OPENSSL_BIN": os.environ.get("OPENSSL_BIN") or shutil.which("openssl"),
                "FINGERPRINT": self.material.cert.fingerprint(hashes.SHA1()).hex().upper()}

        def expand(value):
            def one(match):
                scope, name = match.group(1).rsplit(".", 1)
                return {"secrets": secrets, "inputs": inputs, "needs.preflight.outputs": outputs}[scope].get(name, "")
            return re.sub(r"\$\{\{ ([\w.]+) \}\}", one, str(value))

        for job_name, job in self.workflow["jobs"].items():
            if failed:
                break  # `needs: preflight`
            github_env, github_output, summary = (self.tmp / f"{job_name}.{n}" for n in ("env", "output", "summary"))
            for path in (github_env, github_output, summary):
                path.write_text("")
            defaults = job.get("defaults", {}).get("run", {})
            for step in job["steps"]:
                name = step.get("name") or step.get("uses")
                if "run" not in step or name.startswith(SKIPPED) or (failed and step.get("if") != "always()"):
                    continue
                env = dict(base, GITHUB_ENV=str(github_env), GITHUB_OUTPUT=str(github_output), GITHUB_STEP_SUMMARY=str(summary))
                for source in (self.workflow.get("env", {}), job.get("env", {})):
                    env.update({k: expand(v) for k, v in source.items()})
                env.update(line.split("=", 1) for line in github_env.read_text().splitlines())
                env.update({k: expand(v) for k, v in step.get("env", {}).items()})
                shell = ["bash", "--noprofile", "--norc", "-eo", "pipefail"] if defaults.get("shell") == "bash" else ["bash", "-e"]
                file = self.tmp / "step.sh"
                file.write_text(step["run"])
                directory = self.repo / step.get("working-directory", defaults.get("working-directory", "."))
                result = subprocess.run([*shell, str(file)], cwd=directory, env=env, capture_output=True, text=True, timeout=120)
                ran.append(name)
                log.append(result.stdout + result.stderr)
                if result.returncode:
                    failed.append(name)
            outputs.update(line.split("=", 1) for line in github_output.read_text().splitlines())
            log.append(summary.read_text())
        return failed, ran, "\n".join(log)

    def assert_nothing_left(self):
        self.assertEqual(list(self.home.rglob("*.mobileprovision")), [])
        left = [p.name for p in self.temp.rglob("*") if p.is_file() and p.suffix in (".p8", ".p12", ".mobileprovision", ".ipa")
                or p.name.endswith("keychain-db") or p.name == "ExportOptions.plist"]
        self.assertEqual(left, [])
        for name in ("signing", "asc", "asc-upload", "export"):
            self.assertFalse((self.temp / name).exists(), name)

    def assert_no_secret_in(self, output):
        visible = "\n".join(line for line in output.splitlines() if not line.startswith("::add-mask::"))
        for name, value in self.material.env.items():
            if name not in ("APPLE_TEAM_ID", "ASC_KEY_ID"):
                self.assertNotIn(value, visible, name)
        for password in re.findall(r"^::add-mask::(\S+)$", output, re.M):
            self.assertNotIn(password, visible)
            self.assertNotIn(password, self.log.read_text())

    def calls(self):
        return self.log.read_text()

    def test_a_good_run(self):
        failed, ran, output = self.run_workflow()
        self.assertEqual(failed, [], output)
        self.assertIn("Upload to App Store Connect (TestFlight)", ran)
        self.assertIn("Autark 0.3.25 (7) is processing", output)
        calls = self.calls()
        archive = next(line for line in calls.splitlines() if line.startswith("xcodebuild archive"))
        for expected in ("CODE_SIGN_STYLE=Manual", "AUTARK_PROFILE_Autark=Autark Synthetic Store 1",
                         "AUTARK_PROFILE_AutarkShare=Autark Synthetic Store 3", "CURRENT_PROJECT_VERSION=7"):
            self.assertIn(expected, archive)
        self.assertNotIn("allowProvisioning", calls)
        self.assertIn("key-mode 600", calls)
        self.assertLess(calls.index("security delete-keychain"), calls.index("xcrun altool"))
        self.assert_no_secret_in(output)
        self.assert_nothing_left()

    def test_missing_secret_stops_the_linux_preflight(self):
        secrets = {k: v for k, v in self.material.env.items() if k != "IOS_WIDGET_PROFILE_BASE64"}
        failed, ran, output = self.run_workflow(secrets)
        self.assertEqual(ran, failed)
        self.assertIn("Missing Actions secrets: IOS_WIDGET_PROFILE_BASE64", output)
        self.assertEqual(self.calls(), "")

    def test_wrong_material_never_reaches_xcodebuild_or_the_keychain(self):
        env = self.material.env
        for secrets in (env | {"IOS_DISTRIBUTION_P12_PASSWORD": "wrong-canary"},
                        env | {"IOS_APP_PROFILE_BASE64": fx.b64(b"unsigned")},
                        self.material.changed(1, TeamIdentifier=["ZZZZZZZZZZ"])):
            failed, ran, output = self.run_workflow(secrets)
            self.assertEqual(len(failed), 1, output)
            self.assertEqual(self.calls(), "")
            self.assert_nothing_left()

    def test_failing_archive_and_export_clean_up_and_do_not_upload(self):
        for action in ("archive", "-exportArchive"):
            with self.subTest(action=action):
                self.log.write_text("")
                failed, ran, output = self.run_workflow(fail=action)
                self.assertEqual(len(failed), 1, output)
                self.assertNotIn("Upload to App Store Connect (TestFlight)", ran)
                self.assertNotIn("xcrun", self.calls())
                self.assertIn("security delete-keychain", self.calls())
                self.assert_no_secret_in(output)
                self.assert_nothing_left()

    def test_a_failed_upload_fails_even_with_exit_code_zero(self):
        for fail in ("altool-silent", "altool-exit"):
            with self.subTest(fail=fail):
                failed, _, output = self.run_workflow(fail=fail)
                self.assertEqual(failed, ["Upload to App Store Connect (TestFlight)"], output)
                self.assert_no_secret_in(output)
                self.assert_nothing_left()

    def test_a_version_input_cannot_smuggle_lines_into_the_environment(self):
        failed, _, output = self.run_workflow(inputs={"marketing_version": "1.0.0\nEVIL=1"})
        self.assertEqual(len(failed), 1, output)
        self.assertNotIn("xcodebuild archive", self.calls())
        self.assert_nothing_left()

    def test_every_run_block_is_valid_bash(self):
        for job in self.workflow["jobs"].values():
            for step in job["steps"]:
                if "run" in step:
                    file = self.tmp / "syntax.sh"
                    file.write_text(step["run"])
                    result = subprocess.run(["bash", "-n", str(file)], capture_output=True, text=True)
                    self.assertEqual(result.returncode, 0, f"{step.get('name')}: {result.stderr}")


if __name__ == "__main__":
    unittest.main()
