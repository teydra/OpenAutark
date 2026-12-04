#!/usr/bin/env python3
"""inv-digest.py emit <snapshot.json>            -> prints the logical inventory digest (JSON, counts + sha256 per table, no values)
inv-digest.py compare <snapshot.json> <expected.json> -> exit 0 if every table digest equals, else prints table names + row counts only.
Digest per table = sha256 over the sorted (primary key -> per-column value hashes) of inventory.mjs snapshot rows. Run: python3 -I -X utf8"""
import hashlib, json, sys

def digest(snap):
    out = {"schema": snap["schema"], "integrity": snap["integrity"], "fkViolations": snap["fkViolations"], "tables": {}}
    for t, e in sorted(snap["tables"].items()):
        rows = e.get("rows") or {}
        h = hashlib.sha256(json.dumps({k: v["c"] for k, v in sorted(rows.items())}, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        out["tables"][t] = {"count": e["count"], "columns": len(e["columns"]), "rows_sha256": h}
    return out

def main(argv):
    if len(argv) == 3 and argv[1] == "emit":
        print(json.dumps(digest(json.load(open(argv[2], encoding="utf-8"))), indent=1, sort_keys=True)); return 0
    if len(argv) == 4 and argv[1] == "compare":
        got = digest(json.load(open(argv[2], encoding="utf-8"))); exp = json.load(open(argv[3], encoding="utf-8"))
        bad = []
        for k in ("schema", "integrity", "fkViolations"):
            if got[k] != exp[k]: bad.append(f"{k}: expected {exp[k]} got {got[k]}")
        for t in sorted(set(got["tables"]) | set(exp["tables"])):
            g, e = got["tables"].get(t), exp["tables"].get(t)
            if g != e:
                bad.append(f"table {t}: rows expected {e and e['count']} got {g and g['count']}; columns expected {e and e['columns']} got {g and g['columns']}; row-hash {'differs' if g and e and g['rows_sha256'] != e['rows_sha256'] else 'n/a'}")
        print("\n".join(bad) if bad else "logical inventory equal: %d tables" % len(got["tables"]))
        return 1 if bad else 0
    print(__doc__, file=sys.stderr); return 2

if __name__ == "__main__":
    sys.exit(main(sys.argv))
