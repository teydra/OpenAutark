"""Emit electron-updater metadata from the final signed macOS ZIP, never a build ZIP."""
import argparse
import base64
from datetime import datetime, timezone
import hashlib
from pathlib import Path
import re

ASSET = "autark-mac-universal-notarized.zip"


def manifest(version, zip_path, release_date):
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version) or zip_path.name != ASSET:
        raise ValueError("expected a stable version and the canonical Mac ZIP name")
    size = zip_path.stat().st_size
    if not size:
        raise ValueError("empty Mac ZIP")
    with zip_path.open("rb") as source:
        digest = base64.b64encode(hashlib.file_digest(source, "sha512").digest()).decode("ascii")
    # JSON-style string quotes are valid YAML, including numeric-looking tags/dates.
    return (f'version: "{version}"\n'
            f'files:\n  - url: {ASSET}\n    sha512: {digest}\n    size: {size}\n'
            f'path: {ASSET}\nsha512: {digest}\nreleaseDate: "{release_date}"\n')


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version")
    parser.add_argument("zip", type=Path)
    args = parser.parse_args()
    date = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    print(manifest(args.version, args.zip, date), end="")
