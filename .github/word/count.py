"""count.py <texts.tsv>...: per candidate how often its last words were written rightly, by engine, position and condition (throwaway)."""
import sys
from collections import defaultdict
from words import WORDS, ends

rows = [line.rstrip("\n").split("\t") for name in sys.argv[1:] for line in open(name, encoding="utf-8")]
spell, got, all_ = {k: s for k, _, s in WORDS}, defaultdict(int), defaultdict(int)
engines = sorted({r[6] for r in rows})
cols = [(e, p, c) for e in engines for p in ("on", "alone") for c in ("quiet", "metre", "music")]
for _, key, place, how, _, _, engine, *text in rows:
    all_[key, engine, place, how] += 1
    got[key, engine, place, how] += ends(text[0] if text else "", spell[key])
print("word\tall\t" + "\t".join("/".join(c) for c in cols))
table = []
for key in spell:
    a, g = sum(all_[key, *c] for c in cols), sum(got[key, *c] for c in cols)
    if a:
        table.append((g / a, key + f"\t{100 * g / a:.0f}\t" + "\t".join(f"{100 * got[key, *c] / max(1, all_[key, *c]):.0f}" for c in cols)))
print("\n".join(t for _, t in sorted(table, reverse=True)))
