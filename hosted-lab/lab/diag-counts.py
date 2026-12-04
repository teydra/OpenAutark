#!/usr/bin/env python3
"""diag-counts.py <diff-report.json>   Sanitized diagnosis of an inventory diff: table names and counts only.
No row keys, no values, no examples - the report file itself stays on the VM. Run: python3 -I -X utf8"""
import json, re, sys

def main(p):
    r = json.load(open(p, encoding="utf-8"))
    print(f"verdict={r['verdict']} schema {r['from']} -> {r['to']} unexpected={len(r['unexpected'])} allowed={len(r['allowed'])} notes={len(r['notes'])}")
    print("table | before | after | changed_not_allowed | removed_not_allowed | added | columns_new | columns_gone")
    for t, x in sorted(r["tables"].items()):
        if x["changed"] or x["removed"] or x["added"] or x["columnsGone"] or x["before"] != x["after"]:
            print(f"{t} | {x['before']} | {x['after']} | {x['changed']} | {x['removed']} | {x['added']} | {len(x['columnsNew'])} | {len(x['columnsGone'])}")
    for u in r["unexpected"]:  # strip examples (", e.g. ...") so no row ids/values are printed
        print("unexpected:", re.split(r", e\.g\.", u)[0][:160])
    return 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1]) if len(sys.argv) == 2 else 2)
