#!/usr/bin/env python3
"""Waits after the TestFlight upload until Apple has answered: exit 0 only once App Store Connect shows the build as VALID,
exit 1 with Apple's own words when it refuses the build, and also when no answer came in time. altool's "upload succeeded" says
only that the file arrived; Apple checks it afterwards (build 17 of 0.3.78 was refused that way and the run stayed green).

It only reads (GET) the builds and build uploads of this app, with the key the build was uploaded with.
Usage: asc_accepted.py --key-file AuthKey_X.p8 --key-id X --issuer-id UUID --app-id N --version 1.2.3 --build-number N
                       [--minutes 45]
"""
from __future__ import annotations

import argparse
import sys
import time

from asc_preflight import ApiError, explain, http_get, make_token


def verdict(get, app_id: str, version: str, build_number: str) -> tuple[bool | None, list[str]]:
    """(True, ..) accepted, (False, reasons) refused, (None, state) no answer yet. `get(path, params)` is the API call."""
    seen: list[str] = []
    try:
        uploads = get(f"/v1/apps/{app_id}/buildUploads", {"limit": "50", "sort": "-uploadedDate"}).get("data", [])
    except ApiError as error:
        uploads = []
        seen.append("upload not readable: " + explain(error))
    ours = [u["attributes"] for u in uploads if u["attributes"].get("cfBundleVersion") == build_number
            and u["attributes"].get("cfBundleShortVersionString") == version]
    if ours:  # the newest upload of this number: a refused number may be uploaded again
        state = ours[0].get("state") or {}
        seen.append(f"upload {state.get('state')}")
        if state.get("state") == "FAILED":
            errors = state.get("errors") or [{}]
            return False, [f"{e.get('code', '?')}: {e.get('description') or e.get('message') or 'no text from Apple'}" for e in errors]
    builds = get("/v1/builds", {"filter[app]": app_id, "filter[version]": build_number,
                                "filter[preReleaseVersion.version]": version}).get("data", [])
    state = builds[0]["attributes"].get("processingState") if builds else "not listed"
    seen.append(f"build {state}")
    if state == "VALID":
        return True, seen
    if state in ("FAILED", "INVALID"):
        return False, [f"App Store Connect shows the build as {state}; Apple writes the reason to the account's mail address"]
    return None, seen


def wait(ask, minutes: float, clock=time.monotonic, sleep=time.sleep) -> tuple[bool, list[str]]:
    """Asks every 30 seconds. An unreachable or failing server is no answer: it goes on until the time is over."""
    end = clock() + minutes * 60
    while True:
        try:
            accepted, last = ask()
        except ApiError as error:
            accepted, last = None, [explain(error)]
        except OSError as error:
            accepted, last = None, [f"App Store Connect not reached: {error}"]
        if accepted is not None:
            return accepted, last
        print("no answer yet: " + ", ".join(last), flush=True)
        if clock() >= end:
            return False, [f"Apple has not accepted the build within {minutes:g} minutes ({', '.join(last)}). "
                           "Look in App Store Connect before anything is handed in or uploaded again."]
        sleep(30)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    for name in ("--key-file", "--key-id", "--issuer-id", "--app-id", "--version", "--build-number"):
        parser.add_argument(name, required=True)
    parser.add_argument("--minutes", type=float, default=45)
    args = parser.parse_args(argv)
    with open(args.key_file, "rb") as handle:
        key = handle.read()

    def ask():
        token = make_token(key, args.key_id, args.issuer_id)  # new each time: one lasts 15 minutes
        return verdict(lambda path, params: http_get(token, path, params), args.app_id, args.version, args.build_number)

    accepted, lines = wait(ask, args.minutes)
    name = f"Autark {args.version} ({args.build_number})"
    if accepted:
        print(f"Apple accepted {name}: {', '.join(lines)}")
        return 0
    for line in lines:
        print(f"::error::{name} was not accepted: " + " ".join(line.split()))
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
