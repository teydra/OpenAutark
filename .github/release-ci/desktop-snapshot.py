"""Archive exactly the tracked apps/desktop files from a clean tag checkout.

Run at the repo root before installing dependencies. Files are relative to the ZIP root.
"""
import argparse
from pathlib import Path
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def snapshot(output):
    root = Path("apps/desktop")
    # Reject staged/worktree changes and non-file Git entries (including submodules).
    subprocess.run(["git", "diff", "--quiet", "HEAD", "--", str(root)], check=True)
    records = subprocess.check_output(["git", "ls-tree", "-r", "-z", "HEAD", "--", str(root)])
    entries = {}
    for record in records.removesuffix(b"\0").split(b"\0"):
        meta, name = record.split(b"\t", 1)
        mode, kind, _ = meta.split()
        path = Path(name.decode("utf-8"))
        relative = path.relative_to(root).as_posix()
        if kind != b"blob" or mode not in (b"100644", b"100755") or path.is_symlink() or not path.is_file():
            raise ValueError(f"not a regular checkout file: {path}")
        if "\\" in relative or relative in entries:
            raise ValueError(f"ambiguous ZIP member: {relative}")
        entries[relative] = (path, int(mode, 8))
    # Fixed ZIP metadata: rebuilding the same checkout on the snapshot runner should yield the same digest.
    with ZipFile(output, "x") as archive:
        for name, (path, mode) in entries.items():
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = mode << 16
            archive.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(output) as archive:
        if archive.namelist() != list(entries) or any(
            archive.read(name) != path.read_bytes() for name, (path, _) in entries.items()
        ):
            raise ValueError("archive does not match the tracked desktop tree")
    print(f"{output.name}: verified all {len(entries)} tracked files against the checkout")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    snapshot(parser.parse_args().output)
