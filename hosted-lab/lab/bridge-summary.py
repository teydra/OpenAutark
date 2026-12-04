#!/usr/bin/env python3
"""Render only the four fixed bridge counts and the independent DB verdict."""
from pathlib import Path
import re
import sys

CHECKS = ("memory_content", "settings_content", "wake_retained", "wake_run_evidence")
MARKER = re.compile(r"check=(" + "|".join(CHECKS) + r") count=([01])")
VERDICTS = frozenset(("NOT_RUN", "ERROR", "PASS", "FAIL"))


def render(lines, db_verdict):
    counts = {name: [] for name in CHECKS}
    for line in lines:
        if match := MARKER.fullmatch(line):
            counts[match[1]].append(match[2])
    yield "### Schema 91 stage B: bridge counts and strict DB comparison"
    for name in CHECKS:
        values = counts[name]
        count = values[0] if len(values) == 1 else "not measured" if not values else "invalid"
        yield f"- {name}: {count}"
    verdict = db_verdict if db_verdict in VERDICTS else "ERROR"
    yield f"- Strict DB verdict: {verdict}"


if __name__ == "__main__":
    path = Path(sys.argv[1])
    lines = path.read_text(encoding="utf-8", errors="replace").split("\n") if path.is_file() else ()
    print("\n".join(render(lines, sys.argv[2])))
