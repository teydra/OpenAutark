# Owns: the emulator's proof read against truth.json: per language how many of the spoken orders were told from their first sound until
# 4 s after their last, and how late. Ends with 1 when a language of `must` caught none or a file is missing.
import json, os, sys

truth, out, sound = json.load(open(sys.argv[1], encoding='utf8')), sys.argv[2], sys.argv[3]
bad = 0
for lang in sys.argv[4].split(','):
    path = f'{out}/{lang}-{sound}.tsv'
    if not os.path.exists(path): print('MISSING', lang); bad = 1; continue
    told = [(int(p[0]), p[1]) for p in (l.rstrip('\n').split('\t') for l in open(path, encoding='utf8')) if len(p) > 1]
    late, right, used = [], 0, set()
    for mark in truth[lang]['marks']:
        near = [t for t in told if mark['from'] <= t[0] <= mark['to'] + 4000]
        used.update(near)
        if near: late.append(near[0][0] - mark['to']); right += any(k == mark['kind'].upper() for _, k in near)
    late.sort()
    print(f"CAUGHT {lang} {len(late)}/{len(truth[lang]['marks'])} right kind {right} delay median {late[len(late) // 2] if late else '-'} worst {late[-1] if late else '-'} ms, told besides {len(told) - len(used)}")
    if not late: bad = 1
sys.exit(bad)
