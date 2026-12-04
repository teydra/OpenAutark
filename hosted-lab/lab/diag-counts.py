#!/usr/bin/env python3
"""Print only reviewed fixture table labels and counts; the full report stays on the runner."""
import json
from pathlib import Path
import sys


def main(report, expected):
    r = json.loads(Path(report).read_text(encoding="utf-8"))
    known = json.loads(Path(expected).read_text(encoding="utf-8"))["tables"]
    verdict = "UNEXPECTED_CHANGES" if r["unexpected"] else "NO_UNEXPECTED_CHANGES"
    print(f"verdict={verdict} unexpected={len(r['unexpected'])} allowed={len(r['allowed'])} notes={len(r['notes'])}")
    print("table | before | after | changed_not_allowed | removed_not_allowed | added | columns_new | columns_gone")
    for t in sorted(known.keys() & r["tables"].keys()):
        x = r["tables"][t]
        counts = tuple(int(x[key]) for key in ("before", "after", "changed", "removed", "added"))
        new, gone = len(x["columnsNew"]), len(x["columnsGone"])
        if counts[0] != counts[1] or any(counts[2:]) or new or gone:
            print(t, *counts, new, gone, sep=" | ")
    print(f"unknown_table_count={len(r['tables'].keys() - known.keys())}")
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]) if len(sys.argv) == 3 else 2)
