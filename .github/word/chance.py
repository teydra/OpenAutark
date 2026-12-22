"""How often each candidate stands in ordinary speech (throwaway, ci/hey-autark-word-*).

chance.py <out.tsv> <corpus name> <most lines> < text, one utterance a line
Per candidate: hits anywhere, hits as the last words of a line, lines that are nothing else. A few of the lines at whose end it stands are kept.
"""
import re, sys
from words import WORDS, plain

out, name, most = sys.argv[1], sys.argv[2], int(sys.argv[3])
heads = sorted({s for _, _, spellings in WORDS for s in spellings}, key=len, reverse=True)
quick = re.compile("|".join(sorted({re.escape(max(s.split(), key=lambda w: (w == "autark", len(w)))) for s in heads}, key=len, reverse=True)))
each = [(key, re.compile(r"(?<!\w)(?:" + "|".join(map(re.escape, spellings)) + r")(?!\w)")) for key, _, spellings in WORDS]
count, shown, lines, words = {key: [0, 0, 0] for key, _ in each}, {key: [] for key, _ in each}, 0, 0
for raw in sys.stdin.buffer:
    lines += 1
    if lines > most:
        lines -= 1
        break
    text = raw.decode("utf-8", "replace").strip()
    words += text.count(" ") + 1
    low = text.lower().replace("à", "a").replace("ó", "o")
    if not quick.search(low):
        continue
    low = plain(text)
    for key, rule in each:
        found = list(rule.finditer(low))
        if not found:
            continue
        count[key][0] += len(found)
        if found[-1].end() == len(low):
            count[key][1] += 1
            count[key][2] += found[-1].start() == 0
            if len(shown[key]) < 25 and found[-1].start() > 0:
                shown[key].append(text[:140])
with open(out, "w", encoding="utf-8") as to:
    to.write(f"#\t{name}\t{lines}\t{words}\n")
    for key, (all_, end, alone) in count.items():
        to.write(f"{key}\t{all_}\t{end}\t{alone}\t{all_ / words * 1e6:.3f}\t{end / lines * 1e6:.3f}\n")
    for key, some in shown.items():
        for line in some:
            to.write(f">\t{key}\t{line}\n")
print(name, lines, "lines", words, "words", flush=True)
