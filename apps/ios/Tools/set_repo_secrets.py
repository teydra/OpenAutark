#!/usr/bin/env python3
"""Sets the four repository secrets of testflight.yml through the GitHub API, so that the .p8 never goes through a clipboard or a shell
history and no value is ever printed. Needs `pynacl` (pip install pynacl) and a token that may write Actions secrets of the repo
(taken from `git credential fill` for github.com, or from $GITHUB_TOKEN).

usage:  APPLE_TEAM_ID=... ASC_KEY_ID=... ASC_ISSUER_ID=... python3 set_repo_secrets.py --p8 AuthKey_XXXX.p8 [--repo teydra/OpenAutark]
        python3 set_repo_secrets.py --selftest      (encrypts and decrypts with a throw-away key, touches nothing)
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import re
import subprocess
import sys
import urllib.request


def seal(public_key_b64: str, value: str) -> str:
    from nacl import public
    box = public.SealedBox(public.PublicKey(base64.b64decode(public_key_b64)))
    return base64.b64encode(box.encrypt(value.encode())).decode()


def token() -> str:
    if os.environ.get("GITHUB_TOKEN"):
        return os.environ["GITHUB_TOKEN"]
    out = subprocess.run(["git", "credential", "fill"], input="protocol=https\nhost=github.com\n\n", capture_output=True, text=True).stdout
    match = re.search(r"^password=(.*)$", out, re.M)
    if not match:
        raise SystemExit("no GitHub token (set GITHUB_TOKEN or sign in with git)")
    return match.group(1)


def call(method: str, url: str, tok: str, body: dict | None = None) -> dict:
    request = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None, headers={
        "Authorization": "Bearer " + tok, "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"})
    with urllib.request.urlopen(request, timeout=30) as response:
        raw = response.read()
        return json.loads(raw) if raw else {}


def selftest() -> int:
    from nacl import public
    private = public.PrivateKey.generate()
    sealed = seal(base64.b64encode(bytes(private.public_key)).decode(), "secret value")
    assert public.SealedBox(private).decrypt(base64.b64decode(sealed)).decode() == "secret value"
    print("selftest ok")
    return 0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--repo", default="teydra/OpenAutark")
    parser.add_argument("--p8", help="AuthKey_XXXX.p8")
    parser.add_argument("--selftest", action="store_true")
    args = parser.parse_args(argv)
    if args.selftest:
        return selftest()
    if not args.p8:
        parser.error("--p8 is required")
    values = {name: os.environ.get(name, "") for name in ("APPLE_TEAM_ID", "ASC_KEY_ID", "ASC_ISSUER_ID")}
    with open(args.p8, "rb") as handle:
        values["ASC_KEY_P8_BASE64"] = base64.b64encode(handle.read()).decode()
    missing = [name for name, value in values.items() if not value]
    if missing:
        raise SystemExit("missing: " + ", ".join(missing))
    if not re.fullmatch(r"[A-Z0-9]{10}", values["APPLE_TEAM_ID"]):
        raise SystemExit("APPLE_TEAM_ID must be the 10-character Team ID")
    tok = token()
    base = f"https://api.github.com/repos/{args.repo}/actions/secrets"
    key = call("GET", base + "/public-key", tok)
    for name, value in values.items():
        call("PUT", f"{base}/{name}", tok, {"encrypted_value": seal(key["key"], value), "key_id": key["key_id"]})
        print(f"{name}: set")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
