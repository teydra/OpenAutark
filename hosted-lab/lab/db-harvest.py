"""db-harvest.py <profile-workforce.db> <new-output.db>
Takes a consistent snapshot of the app's database AFTER the app has stopped, with SQLite's own online-backup API.
Nothing is deleted or truncated: a non-empty -wal is read by SQLite itself (its rows end up in the snapshot).
Refuses (exit 1) if the output exists, the source is missing, or the snapshot fails integrity_check.
Prints one line of measured facts: wal_bytes_before, schema (meta.schema), user_version, integrity.
Run as: python3 -I -X utf8 db-harvest.py <src> <dst>"""
import os
import sqlite3
import sys


def main(src, dst):
    if not os.path.isfile(src):
        print("FAIL source database missing", file=sys.stderr)
        return 1
    if os.path.exists(dst):
        print("FAIL output exists (must be fresh)", file=sys.stderr)
        return 1
    wal = src + "-wal"
    wal_bytes = os.path.getsize(wal) if os.path.exists(wal) else 0
    s = sqlite3.connect(f"file:{src}?mode=rw", uri=True, timeout=10)
    try:
        d = sqlite3.connect(dst)
        try:
            s.backup(d)
        finally:
            d.close()
    finally:
        s.close()
    c = sqlite3.connect(f"file:{dst}?mode=ro", uri=True)
    try:
        integ = c.execute("PRAGMA integrity_check").fetchone()[0]
        uv = c.execute("PRAGMA user_version").fetchone()[0]
        row = c.execute("SELECT value FROM meta WHERE key='schema'").fetchone()
        schema = row[0] if row else "missing"
    finally:
        c.close()
    print(f"wal_bytes_before={wal_bytes} schema={schema} user_version={uv} integrity={integ}")
    return 0 if integ == "ok" and schema != "missing" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]) if len(sys.argv) == 3 else 2)
