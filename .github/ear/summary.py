"""Counts it all: results.json and summary.md, numbers and file names only (throwaway, ci/hey-autark-ear-*).

summary.py <work folder> <result folder>
work: sets/<set>.tsv, hits/<set>.tsv, clips/<voice>/<voice>.tsv, hits/clips-<voice>.tsv, judged/<name>-<language>.tsv, cpu.txt
"""
import bisect, collections, glob, json, os, sys
from scipy.stats import chi2

work, out = sys.argv[1:]
RATE = 16000
os.makedirs(out, exist_ok=True)


def lines(path):
    if not os.path.exists(path):
        return []
    return [l.split("\t") for l in open(path, encoding="utf-8").read().split("\n") if l]


def judged(name, language):
    return {os.path.basename(p): t == "true" for p, t in lines(f"{work}/judged/{name}-{language}.tsv")}


def rate(n, hours):
    """n an hour, with the 95% range a count like this allows."""
    if not hours:
        return None
    low = chi2.ppf(.025, 2 * n) / 2 if n else 0
    return dict(count=n, per_hour=round(n / hours, 2), low=round(low / hours, 2), high=round(chi2.ppf(.975, 2 * n + 2) / 2 / hours, 2))


sets = []
for path in sorted(glob.glob(f"{work}/hits/set-*.tsv")):
    name = os.path.basename(path)[4:-4]
    files = lines(f"{work}/sets/{name}.tsv")
    starts, rows = [int(f[0]) for f in files], lines(path)
    length = next(int(r[1]) for r in rows if r[0] == "length")
    file_of = lambda at: files[bisect.bisect_right(starts, max(0, at - 1)) - 1]
    long = collections.Counter()
    for f, begin, end in zip(files, starts, starts[1:] + [length]):
        long[f[2]] += end - begin
    said = {l: judged(name, l) for l in ("de", "en") if name[:3] == l + "-" or name[:3] not in ("de-", "en-")}
    app = []
    for r in rows:
        if r[0] == "app":
            f = file_of(int(r[1]))
            app.append(dict(s=round(int(r[1]) / RATE, 2), file=f[1], in_file_s=round((int(r[1]) - int(f[0])) / RATE, 2), tag=f[2], voice=r[3] == "voice",
                            accepted={l: r[3] == "voice" and said[l].get(os.path.basename(r[4])) for l in said}))  # None: never judged
    raw = [file_of(int(r[1]))[2] for r in rows if r[0] == "raw"]
    for tag in ["all"] + sorted(long) * (len(long) > 1):
        hours = (length if tag == "all" else long[tag]) / RATE / 3600
        mine = [a for a in app if tag in ("all", a["tag"])]
        sets.append(dict(set=name, part={"Y": "with vocals", "N": "without vocals"}.get(tag, tag), hours=round(hours, 2), files=sum(tag in ("all", f[2]) for f in files),
                         ear_hits_no_pause=rate(sum(tag in ("all", t) for t in raw), hours), ear_hits=rate(len(mine), hours),
                         no_voice_in_the_take=sum(not a["voice"] for a in mine),
                         wakes={l: None if any(a["accepted"][l] is None for a in mine) else rate(sum(a["accepted"][l] for a in mine), hours) for l in said}, hits=mine if tag == "all" else None))

voices = []
for path in sorted(glob.glob(f"{work}/hits/clips-*.tsv")):
    name = os.path.basename(path)[6:-4]
    about = {l[0]: l for l in lines(f"{work}/clips/{name}/{name}.tsv")}
    language = "de" if name == "kerstin" else "en"
    said, by = judged("clips-" + name, language), collections.defaultdict(list)
    for clip, hits, begin, cut, wav in lines(path):
        end, hits = int(about[clip][1]), [int(h) for h in hits.split(",") if h]
        by[clip.rsplit("-", 1)[1]].append(dict(
            clip=clip, late_s=[round((h - end) / RATE, 2) for h in hits], level_dbfs=float(about[clip][2]), speaker=int(about[clip][3]),
            heard=any(-.2 * RATE <= h - end <= .5 * RATE for h in hits[:1]), any=bool(hits), voice=cut == "voice",
            accepted=cut == "voice" and said[os.path.basename(wav)]))
    for how in ("quiet", "room", "music10", "music5"):
        c = by[how]
        voices.append(dict(voice=name, condition=how, said=len(c), heard=sum(x["heard"] for x in c), hit_at_any_time=sum(x["any"] for x in c),
                           heard_and_accepted=sum(x["heard"] and x["accepted"] for x in c), heard_but_no_voice_in_the_take=sum(x["heard"] and not x["voice"] for x in c),
                           speakers=len({x["speaker"] for x in c}), clips=c))

cpu = [float(x) for x in open(f"{work}/cpu.txt").read().split()] if os.path.exists(f"{work}/cpu.txt") else []
json.dump(dict(run=os.environ.get("GITHUB_RUN_ID"), commit=os.environ.get("GITHUB_SHA"), size=os.environ.get("SIZE"), back_ms=os.environ.get("BACK"),
               pause_ms=os.environ.get("PAUSE"), sets=sets, voices=voices, cpu_seconds_per_hour_of_sound=cpu), open(f"{out}/results.json", "w"), indent=1)


def show(r):
    return "–" if r is None else f'{r["count"]} = {r["per_hour"]}/h ({r["low"]}–{r["high"]})'


text = ["# Hey Autark: wrong wakes and misses", "", "Count = per hour (95% range).", "",
        "| Set | part | hours | files | ear alone, never pausing | ear, with the app's pause | after the check, de | after the check, en |", "|---|---|---|---|---|---|---|---|"]
for s in sets:
    text.append(f'| {s["set"]} | {s["part"]} | {s["hours"]} | {s["files"]} | {show(s["ear_hits_no_pause"])} | {show(s["ear_hits"])} | {show(s["wakes"].get("de"))} | {show(s["wakes"].get("en"))} |')
text += ["", "| Voice | condition | said | heard | heard and accepted | heard, but no voice found in the take | speakers |", "|---|---|---|---|---|---|---|"]
for v in voices:
    text.append(f'| {v["voice"]} | {v["condition"]} | {v["said"]} | {v["heard"]} | {v["heard_and_accepted"]} | {v["heard_but_no_voice_in_the_take"]} | {v["speakers"]} |')
text += ["", f"CPU seconds of WordEar for one hour of sound, three times: {cpu}"]
open(f"{out}/summary.md", "w", encoding="utf-8").write("\n".join(text) + "\n")
print("\n".join(text))
