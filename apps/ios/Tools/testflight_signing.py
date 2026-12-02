"""Puts existing signing material onto a macOS runner for one build, and takes it away again. Talks to nobody but `security`.

install: checks the material (testflight_material.validate_signing) before touching anything, then makes a temporary keychain,
         imports the distribution identity, installs the three profiles under their UUIDs and writes ExportOptions.plist.
         Profile names go to --github-env as AUTARK_PROFILE_<product>. A failing step undoes what was done.
cleanup: restores the keychain search list, deletes the keychain and removes exactly the files `install` recorded.
         Safe to run twice and after a half-finished install. Needs only the Python standard library.

Nothing is created, changed, revoked or deleted at Apple.

usage: testflight_signing.py install --state-dir DIR --github-env FILE
       testflight_signing.py cleanup --state-dir DIR
"""
import argparse
import json
import os
import plistlib
import re
import secrets
import shutil
import subprocess
import sys
from pathlib import Path

KEYCHAIN = "autark-signing.keychain-db"
STATE = "state.json"
P12_FILE = "distribution.p12"
EXPORT_OPTIONS = "ExportOptions.plist"
# bundle ID -> Xcode setting per target (PRODUCT_NAME), see Tools/archive-release.sh
SETTINGS = {
    "com.teydralab.autark": "AUTARK_PROFILE_Autark",
    "com.teydralab.autark.widgets": "AUTARK_PROFILE_AutarkWidgets",
    "com.teydralab.autark.share": "AUTARK_PROFILE_AutarkShare",
}
PROFILE_FILE = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\.mobileprovision")


class SigningError(Exception):
    """Static text only: command arguments contain passwords and never go into a message."""


def security(args):
    """Run macOS `security <args>` and return its output."""
    try:
        result = subprocess.run(["security", *args], capture_output=True, text=True, timeout=120, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise SigningError(f"security {args[0]} could not be run") from None
    if result.returncode != 0:
        raise SigningError(f"security {args[0]} failed with exit code {result.returncode}")
    return result.stdout


def profile_dirs(home):
    """Xcode 16 and later read the second folder, older tools the first."""
    return [Path(home) / "Library/MobileDevice/Provisioning Profiles",
            Path(home) / "Library/Developer/Xcode/UserData/Provisioning Profiles"]


def write_private(path, data):
    """A new file only its owner can read; an existing one is never overwritten."""
    handle = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
    with os.fdopen(handle, "wb") as stream:
        stream.write(data)


def save_state(state_dir, state):
    temporary = state_dir / (STATE + ".new")
    temporary.write_text(json.dumps(state), encoding="utf-8")
    os.replace(temporary, state_dir / STATE)


def runner_p12(identity, password):
    """The validated identity as a PKCS#12 that macOS's `security import` reads, whatever tool exported the original:
    SHA-1 MAC and 3DES. Its password is made for this run, so the stored one never appears on a command line."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.serialization import PrivateFormat, pkcs12

    encryption = (PrivateFormat.PKCS12.encryption_builder()
                  .kdf_rounds(50000)
                  .key_cert_algorithm(pkcs12.PBES.PBESv1SHA1And3KeyTripleDESCBC)
                  .hmac_hash(hashes.SHA1())
                  .build(password.encode()))
    return pkcs12.serialize_key_and_certificates(b"Autark distribution", identity.key, identity.cert, None, encryption)


def export_options(team, profiles):
    return {
        "method": "app-store-connect",
        "destination": "export",
        "signingStyle": "manual",
        "signingCertificate": "Apple Distribution",
        "teamID": team,
        "provisioningProfiles": {profile.bundle: profile.name for profile in profiles},
        "manageAppVersionAndBuildNumber": False,
        "uploadSymbols": True,
        "testFlightInternalTestingOnly": False,
    }


def install(env, state_dir, github_env, home, run=security, log=print, **validation):
    from cryptography.hazmat.primitives import hashes
    from testflight_material import validate_signing

    material = validate_signing(env, **validation)  # nothing is touched if anything is wrong
    state_dir = Path(state_dir)
    if state_dir.exists():
        raise SigningError("the state folder already exists; run cleanup first")
    state_dir.mkdir(mode=0o700, parents=True)
    try:
        state = {"search_list": None, "profiles": []}
        save_state(state_dir, state)
        keychain = str(state_dir / KEYCHAIN)
        keychain_password = secrets.token_hex(24)
        p12_password = secrets.token_hex(24)
        log("::add-mask::" + keychain_password)
        log("::add-mask::" + p12_password)

        run(["create-keychain", "-p", keychain_password, keychain])
        run(["set-keychain-settings", "-lut", "21600", keychain])
        run(["unlock-keychain", "-p", keychain_password, keychain])
        p12 = state_dir / P12_FILE
        write_private(p12, runner_p12(material.identity, p12_password))
        try:
            run(["import", str(p12), "-k", keychain, "-f", "pkcs12", "-P", p12_password,
                 "-T", "/usr/bin/codesign", "-T", "/usr/bin/security"])
        finally:
            p12.unlink()
        run(["set-key-partition-list", "-S", "apple-tool:,apple:,codesign:", "-s", "-k", keychain_password, keychain])

        previous = [line.strip().strip('"') for line in run(["list-keychains", "-d", "user"]).splitlines() if line.strip()]
        state["search_list"] = previous
        save_state(state_dir, state)
        run(["list-keychains", "-d", "user", "-s", keychain, *previous])

        # `-v` lists only identities macOS trusts for code signing (chain through Apple's WWDR intermediate, validity).
        # Asked with the search list already set, as codesign will see it.
        fingerprint = material.identity.cert.fingerprint(hashes.SHA1()).hex().upper()
        found = run(["find-identity", "-v", "-p", "codesigning", keychain])
        if not re.search(rf"^\s*\d+\)\s+{fingerprint}\s", found, re.M):
            raise SigningError("macOS does not accept the distribution identity for code signing "
                               "(untrusted chain, revoked or expired)")

        for folder in profile_dirs(home):
            folder.mkdir(parents=True, exist_ok=True)
            for profile in material.profiles:
                path = folder / f"{profile.uuid}.mobileprovision"
                if os.path.lexists(path):
                    raise SigningError("a provisioning profile with this UUID is already installed; it is left untouched")
                state["profiles"].append(str(path))
                save_state(state_dir, state)  # recorded before it exists, so cleanup never misses it
                write_private(path, profile.data)

        options = state_dir / EXPORT_OPTIONS
        write_private(options, plistlib.dumps(export_options(material.team, material.profiles)))
        with open(github_env, "a", encoding="utf-8", newline="\n") as stream:
            for profile in material.profiles:
                stream.write(f"{SETTINGS[profile.bundle]}={profile.name}\n")
            stream.write(f"AUTARK_EXPORT_OPTIONS={options}\n")
    except BaseException:
        for problem in cleanup(state_dir, home, run):
            log("::error::cleanup after the failure: " + problem)
        raise
    log("signing material installed: temporary keychain, 3 profiles, ExportOptions.plist")


def cleanup(state_dir, home, run=security):
    """Undo `install`. Returns what could not be removed (empty = clean)."""
    state_dir = Path(state_dir)
    if not state_dir.exists():
        return []
    problems = []
    try:
        state = json.loads((state_dir / STATE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        state = {}
        if (state_dir / STATE).exists():
            problems.append("the state file cannot be read; installed profiles are unknown")

    previous = state.get("search_list")
    if previous is not None:
        try:
            run(["list-keychains", "-d", "user", "-s", *previous])
        except SigningError as error:
            problems.append(str(error))

    keychain = state_dir / KEYCHAIN
    if keychain.exists():
        try:
            run(["delete-keychain", str(keychain)])
        except SigningError:
            pass  # the file is removed below either way

    allowed = profile_dirs(home)
    files = [state_dir / P12_FILE, keychain]
    for recorded in state.get("profiles", []):
        path = Path(recorded)
        if path.parent in allowed and PROFILE_FILE.fullmatch(path.name):
            files.append(path)
        else:
            problems.append("the state file names a path that is not an installed profile; it is left untouched")
    for path in files:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            problems.append(f"could not remove {path.name}")

    if not problems:  # keep the record while something is left, so a second run can finish
        shutil.rmtree(state_dir, ignore_errors=True)
        if state_dir.exists():
            problems.append("could not remove the state folder")
    return problems


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("command", choices=("install", "cleanup"))
    parser.add_argument("--state-dir", required=True)
    parser.add_argument("--github-env", help="file the AUTARK_* settings are appended to (install)")
    args = parser.parse_args(argv)
    home = os.environ.get("HOME") or str(Path.home())
    if args.command == "cleanup":
        problems = cleanup(args.state_dir, home)
        for problem in problems:
            print("::error::" + problem)
        if not problems:
            print("signing material removed")
        return 1 if problems else 0
    if not args.github_env:
        parser.error("install needs --github-env")
    try:
        install(os.environ, args.state_dir, args.github_env, home)
    except SigningError as error:
        print(f"::error::{error}")
        return 1
    except Exception as error:
        # InvalidMaterial carries static text; anything else could quote an input, so only its type is named.
        text = str(error) if type(error).__name__ == "InvalidMaterial" else f"signing setup failed ({type(error).__name__})"
        print(f"::error::{text}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
