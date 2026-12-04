#!/usr/bin/env python3
"""Read-only Stage B bridge checks, run after the app stops. No values, paths or IDs printed."""
import json
from pathlib import Path, PurePosixPath
import re
import sqlite3
import sys
from contextlib import closing

CHECKS = ("memory_content", "settings_content", "wake_retained", "wake_run_evidence")
WAKE_FIELDS = ("agent_id", "task_id", "conversation_id", "reason", "note")


def db(path):
    conn = sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def safe_read(base, rel, limit):
    # Legacy marker is a POSIX relative path, not an absolute path, drive or symlink.
    parts = rel.split("/")
    if any(p in {"", ".", ".."} or re.search(r'[\\:<>"|?*\x00-\x1f]', p) for p in parts):
        raise ValueError()
    file = base
    if file.is_symlink():
        raise ValueError()
    for part in parts:
        file = file / part
        if file.is_symlink():
            raise ValueError()
    if not file.is_file() or file.stat().st_size > limit:
        raise ValueError()
    return file.read_bytes().decode("utf-8")


def memory_content(old, new, profile):
    items = list(old.execute("SELECT id, title, body FROM knowledge WHERE expired_at IS NULL AND kind <> 'observation'"))
    if len(items) != 1:
        return 0
    count = 0
    for item in items:
        marker = new.execute("SELECT value FROM meta WHERE key = ?", ("memory.old-id." + item["id"],)).fetchone()
        if not marker or new.execute("SELECT 1 FROM knowledge WHERE id = ?", (item["id"],)).fetchone():
            continue
        rel = marker["value"]
        if not isinstance(rel, str) or not rel.startswith("company/") or PurePosixPath(rel).suffix != ".md":
            continue
        raw = safe_read(profile, "memory/" + rel, 65_536)
        header, delimiter, body = raw[4:].partition("\n---\n\n")
        titles = [line.removeprefix("title: ") for line in header.splitlines() if line.startswith("title: ")]
        if not raw.startswith("---\n") or not delimiter or len(titles) != 1:
            continue
        title = json.loads(titles[0]) if titles[0].startswith('"') else titles[0]
        if title == item["title"] and body == item["body"] + "\n":
            count += 1
    return count


def unique_object(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError()
        out[key] = value
    return out


def settings_content(old, new, profile):
    rows = list(old.execute("SELECT key, value FROM settings"))
    if len(rows) != 1 or rows[0]["key"] != "profile":
        return 0
    expected = json.loads(rows[0]["value"], object_pairs_hook=unique_object)
    if not isinstance(expected, dict) or set(expected) != {"name", "language"}:
        return 0
    if new.execute("SELECT 1 FROM settings WHERE key='profile'").fetchone():
        return 0
    raw = safe_read(profile, "settings.json", 1_048_576)
    # The v0.3.14 writer emits JSON with standalone // comment lines, not inline comments.
    lines = raw.splitlines()
    for i, line in enumerate(lines):
        if line.lstrip().startswith('"profile":') and i and lines[i - 1].lstrip().startswith("// Not applied"):
            return 0
    actual = json.loads("\n".join(line for line in lines if not line.lstrip().startswith("//")),
                        object_pairs_hook=unique_object).get("profile")
    return int(isinstance(actual, dict) and all(actual.get(k) == v for k, v in expected.items()))


def wake_evidence(old, new, started, stopped):
    rows = list(old.execute("SELECT * FROM wakes"))
    if len(rows) != 1 or not 0 < started <= stopped:
        return 0, 0
    expected = rows[0]
    lookup = "agent_id IS ? AND task_id IS ? AND conversation_id IS ? AND reason IS ? AND note IS ?"
    retained = list(new.execute(f"SELECT id FROM wakes WHERE {lookup}", tuple(expected[k] for k in WAKE_FIELDS)))
    old_run_ids = {row["id"] for row in old.execute("SELECT id FROM runs")}
    candidates = [row for row in new.execute("""
        SELECT id, status, started_at, ended_at FROM runs
        WHERE agent_id IS ? AND task_id IS ? AND conversation_id IS ? AND trigger IS ?
          AND started_at BETWEEN ? AND ?
    """, (expected["agent_id"], expected["task_id"], expected["conversation_id"], expected["reason"], started, stopped))
        if row["id"] not in old_run_ids]
    if len(retained) == 1 and not candidates:
        # A claimed (suffixed) wake is still in the DB; this does not assert a pending/unclaimed queue state.
        wake_id = retained[0]["id"]
        return int(wake_id == expected["id"] or wake_id.startswith(expected["id"] + ".")), 0
    if retained or new.execute("SELECT 1 FROM wakes WHERE id = ? OR substr(id, 1, ?) = ?",
                               (expected["id"], len(expected["id"]) + 1, expected["id"] + ".")).fetchone():
        return 0, 0
    # Corroboration, not an FK to the wake: one newly observed, finished matching run in the measured window.
    if expected["due_at"] > started or len(candidates) != 1:
        return 0, 0
    run = candidates[0]
    return 0, int(run["status"] in {"done", "failed"} and isinstance(run["ended_at"], int)
                  and started <= run["started_at"] <= run["ended_at"] <= stopped)


def main(argv):
    memory = settings = retained = observed = 0
    try:
        _, before, after, profile, started, stopped = argv
        with closing(db(before)) as old, closing(db(after)) as new:
            if [c.execute("SELECT value FROM meta WHERE key='schema'").fetchone()[0] for c in (old, new)] != ["91", "109"]:
                raise ValueError()
            for check in (memory_content, settings_content):
                try:
                    value = check(old, new, Path(profile))
                except (OSError, ValueError, AttributeError, sqlite3.Error):
                    value = 0
                if check is memory_content:
                    memory = value
                else:
                    settings = value
            retained, observed = wake_evidence(old, new, int(started), int(stopped))
    except (OSError, ValueError, TypeError, IndexError, sqlite3.Error):
        pass
    for name, count in zip(CHECKS, (memory, settings, retained, observed)):
        print(f"check={name} count={count}")
    return 0 if memory == settings == 1 and retained + observed == 1 else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
