"""Counts how often each net misses the words and how often it reacts to anything else, from what the pieces of a measurement heard.
Owns: joining the pieces, the tables, every share, rate and range. Never: a sound, a limit, or a rate taken from a piece (they hand on
what was heard, row by row, so pieces and one whole give the same numbers). Plain Python: it starts at once, anywhere.

tally.py count <out folder> <units> <folder of a piece>...    table.md and results.json; units: everything that must be in it, commas between
                                                              (voice sets, long sounds; "try:" before what may be left out), or -
tally.py same <folder of the whole> <folder of a piece>...    every row of the one against every row of the others; fails if one differs

A piece holds: about/<voices>.tsv (measure.py calls), hits/<net>@<limit>/clips.tsv and set-<sound>.tsv (Ear.java check), clear.tsv (which
calls a recognizer understands without a room), units.tsv (which voices, which part of them; which long sounds), limits.tsv, cpu.txt, machine.txt.
"""
import collections, glob, json, math, os, statistics, sys

RATE = 16000
EARLY, LATE = .2, .5  # a hit from 0.2 s before to 0.5 s after the end of the words answers them
BEHIND = dict(tv10=("tv", 10), tv5=("tv", 5), music10=("music", 10), music5=("music", 5), noise10=("noise", 10), noise5=("noise", 5), noise0=("noise", 0))
NAMES = dict(quiet="quiet, close", room="quiet, in a room", tv10="television 10 dB below", tv5="television 5 dB below",
             music10="music 10 dB below", music5="music 5 dB below")
SOFT = dict(noise10="a room's steady noise 10 dB below", noise5="a room's steady noise 5 dB below", noise0="a room's steady noise as loud as the call")  # softly spoken: only where they are asked for by name (ways.py)
HELD = ("text", "alone")


def lines(path):
    return [l.split("\t") for l in open(path, encoding="utf-8").read().split("\n") if l] if os.path.exists(path) else []


class Heard:
    """Everything the pieces heard. A row two pieces both have must be the same in both."""

    def __init__(self, folders):
        self.about, self.hits, self.sets, self.clear = {}, collections.defaultdict(dict), collections.defaultdict(dict), {}
        self.limits, self.cpu, self.machines, self.twice, self.apart = {}, collections.defaultdict(list), {}, 0, []
        parts = collections.defaultdict(set)
        for folder in folders:
            if not os.path.isdir(folder):
                raise SystemExit(f"no piece in {folder}")
            for path in sorted(glob.glob(f"{folder}/about/*.tsv")):
                for row in lines(path):
                    self.put(self.about, row[0], row[1:], "call")
            for path in sorted(glob.glob(f"{folder}/hits/*/*.tsv")):
                net, name = os.path.basename(os.path.dirname(path)), os.path.basename(path)[:-4]
                if name == "clips":
                    for row in lines(path):
                        self.put(self.hits[net], row[0], row[1:], net)
                else:
                    self.put(self.sets[name[4:]], net, lines(path), name)
            for key, clear in lines(f"{folder}/clear.tsv"):
                self.put(self.clear, key, clear, "clear")
            for net, name, value in lines(f"{folder}/limits.tsv"):
                self.put(self.limits, (net, name), value, "limit")
            for name, piece in lines(f"{folder}/units.tsv"):
                which, of = piece.split("/")
                parts[name, int(of)].add(int(which))
            for net, seconds in lines(f"{folder}/cpu.txt"):
                self.cpu[net].append(float(seconds))
            self.machines[os.path.basename(os.path.normpath(folder))] = " ".join(" ".join(l) for l in lines(f"{folder}/machine.txt"))
        self.nets = sorted({f"{net}@{name}-{value}" for (net, name), value in self.limits.items()} | set(self.hits) | {n for by in self.sets.values() for n in by})
        self.units, sizes = {name for name, _ in parts}, collections.Counter(name for name, _ in parts)
        self.apart += [f"{name} is cut in two ways" for name, n in sizes.items() if n > 1]
        self.missing = [f"{name}: part {k} of {of}" for (name, of), have in sorted(parts.items()) for k in range(1, of + 1) if k not in have]
        for net in self.nets:
            lost = len(self.about.keys() - self.hits[net].keys())
            if lost:
                self.missing.append(f"{net}: {lost} of {len(self.about)} calls")
            more = len(self.hits[net].keys() - self.about.keys())
            if more:
                self.missing.append(f"{net}: what {more} of its calls are")
            self.missing += [f"{net}: {name}" for name, by in sorted(self.sets.items()) if net not in by]
            self.missing += [f"{net}: the end of {name}" for name, by in sorted(self.sets.items()) if net in by and not any(r[0] == "length" for r in by[net])]
        for name, by in sorted(self.sets.items()):
            if len({r[1] for rows in by.values() for r in rows if r[0] == "length"}) > 1:
                self.apart.append(f"{name} is not the same sound for every net")

    def put(self, into, key, value, what):
        if key in into:
            self.twice += 1
            if into[key] != value:
                self.apart.append(f"{what} {key}: {into[key]} and {value}"[:300])
        into.setdefault(key, value)


def least(n, held):
    """The mean at which n or fewer come with this chance."""
    chance = lambda mean: math.fsum(math.exp(k * math.log(mean) - mean - math.lgamma(k + 1)) for k in range(n + 1))
    low, high = 1e-9, n + 10 * math.sqrt(n + 1) + 10
    for _ in range(100):
        middle = (low + high) / 2
        low, high = (middle, high) if chance(middle) > held else (low, middle)
    return low


def an_hour(n, much):
    """n an hour, with the range a count like this allows (95%)."""
    return f"{n / much:.2f} ({(least(n - 1, .975) if n else 0) / much:.2f}–{least(n, .025) / much:.2f})"


def late(values):
    """The middle and the late 5 of 100, in seconds."""
    values = sorted(values)
    return f"{statistics.median(values) / RATE:+.2f} / {values[math.ceil(.95 * len(values)) - 1] / RATE:+.2f}" if values else "–"


def table(head, rows):
    return ["| " + " | ".join(head) + " |", "|---" * len(head) + "|", *("| " + " | ".join(map(str, r)) + " |" for r in rows), ""]


def count(out, units, *folders):
    all_of = Heard(folders)
    asked = [] if units == "-" else units.split(",")
    left = [u[4:] for u in asked if u.startswith("try:") and u[4:] not in all_of.units]
    all_of.missing += [f"{u}: nobody measured it" for u in asked if not u.startswith("try:") and u not in all_of.units]
    if all_of.missing or all_of.apart:
        raise SystemExit("\n".join(["NO TABLE: pieces are missing or do not agree", *(f"missing: {m}" for m in all_of.missing[:50]), *(f"differs: {a}" for a in all_of.apart[:50])]))
    nets, about = all_of.nets, all_of.about
    voices, near, talk = (collections.defaultdict(dict) for _ in range(3))
    delays, said = collections.defaultdict(lambda: collections.defaultdict(dict)), collections.defaultdict(collections.Counter)
    after = collections.Counter()
    unread = {net for net in nets if any(r[2] == "unread" for r in all_of.hits[net].values()) or any(r[0] == "app" and r[3] == "unread" for by in all_of.sets.values() for r in by.get(net, []))}
    for net in nets:
        for clip, (hits, _, verdict, *_) in all_of.hits[net].items():
            name, who, kind, how, end, key, *_ = about[clip]
            hits, end = [int(h) for h in hits.split(",") if h], int(end)
            if hits:
                said[net, "calls" if kind == "yes" else "look-alikes"][verdict] += 1
            if kind == "near":
                n = near[name, how].setdefault(net, [0, 0, 0])
                n[0] += 1; n[1] += len(hits) > 0; n[2] += verdict in HELD
                continue
            early = 1 if "-real" in name else EARLY  # a real microphone hisses on after the word, so where that ends is a guess there
            heard = len(hits) > 0 and -early * RATE <= hits[0] - end <= LATE * RATE
            if heard:
                delays[name][net][clip] = hits[0] - end
            elif hits and hits[0] - end > LATE * RATE:
                after[name, net] += 1
            for which in ("all", "clear") if all_of.clear.get(key) == "true" else ("all",):
                n = voices[which, name, how].setdefault(net, [0, 0, 0])
                n[0] += 1; n[1] += not heard; n[2] += not (heard and verdict in HELD)
        for name, by in all_of.sets.items():
            app = [r for r in by[net] if r[0] == "app"]
            talk[name][net] = (int(next(r[1] for r in by[net] if r[0] == "length")) / RATE / 3600, len(app), sum(r[3] in HELD for r in app))
            for r in app:
                said[net, "wrong reactions"][r[3]] += 1
    share = lambda net, n: f"{n[1]} = {100 * n[1] / n[0]:.1f}% / " + ("–" if net in unread else f"{n[2]} = {100 * n[2] / n[0]:.1f}%")
    rate = lambda net, n: f"{an_hour(n[1], n[0])} / " + ("–" if net in unread else an_hour(n[2], n[0]))
    clearly = lambda which, name: name + ("" if which == "all" else ", clearly spoken")
    sums = collections.defaultdict(dict)
    for name, by in talk.items():
        for net, n in by.items():
            to = "all music" if "music" in name else "all talk"
            sums[to][net] = tuple(a + b for a, b in zip(sums[to].get(net, (0, 0, 0)), n))

    text = ["Missed of all calls: by the ear alone / after the text check.", ""]
    text += table(["Voices", "Around them", "Calls", *nets], ([clearly(which, name), NAMES[how], by[nets[0]][0], *(share(n, by[n]) for n in nets)]
                  for (which, name, how), by in sorted(voices.items(), key=lambda v: (v[0][0], v[0][1], list(NAMES).index(v[0][2])))))
    text += ["Look-alikes taken for the words: by the ear alone / after the text check.", ""]
    text += table(["Voices", "Around them", "Said", *nets], ([name, NAMES[how], by[nets[0]][0], *(share(n, by[n]) for n in nets)] for (name, how), by in sorted(near.items())))
    text += ["Wrong reactions an hour (95% range): by the ear alone / after the text check.", ""]
    text += table(["Sound", "Hours", *nets], ([name, f"{by[nets[0]][0]:.1f}", *(rate(n, by[n]) for n in nets)] for name, by in [*sorted(talk.items()), *sorted(sums.items())]))

    # one line a net, over the German and English calls: accents, look-alikes and the old set stay in the tables above
    glance = []
    for net in nets:
        row = [net]
        for how in ("quiet", "room"):
            some = [by[net] for (which, name, at), by in voices.items() if which == "all" and at == how and name[:3] in ("de-", "en-") and "-old." not in name]
            row.append(share(net, [sum(n[i] for n in some) for i in range(3)]) + f" of {sum(n[0] for n in some)}" if some else "–")
        glance.append([*row, *(rate(net, sums[s][net]) if s in sums else "–" for s in ("all talk", "all music"))])
    text += ["One line a net, German and English calls together (no accents, not the old set).", ""]
    text += table(["Net", NAMES["quiet"], NAMES["room"], "wrong an hour of talk", "wrong an hour of music"], glance)

    text += ["When the ear reacts, in seconds after the end of the words: the middle / the late 5 of 100 of the calls it hears; then the same calls against today's net at the same limit "
             "(only calls both hear, + is later); then how many it answers only after 0.5 s, which count as missed.", ""]
    rows, everyone = [], sorted(n for n in delays)
    today = lambda net: next((o for o in nets if o.startswith("old@" + net.split("@")[1].split("-")[0])), None)
    groups = [(n, [n]) for n in everyone] + [("all but accents and real recordings", [n for n in everyone if "-real" not in n and not n.startswith("xx-")])]
    for title, names in groups:
        for net in nets:
            mine = {c: d for n in names for c, d in delays[n][net].items()}
            old = {c: d for n in names for c, d in delays[n].get(today(net), {}).items()} if today(net) else {}
            both = [mine[c] - old[c] for c in mine if c in old]
            rows.append([title, net, len(mine), late(mine.values()), "–" if today(net) == net else f"{late(both)} ({len(both)} calls)", sum(after[n, net] for n in names)])
    text += table(["Voices", "Net", "Heard", "After the words", "Against today's net", "Later than 0.5 s"], rows)

    text += ["What the text check said when the ear had reacted. \"The name alone\": the take's text had lost the name, and the name heard once more by itself held it. "
             "\"Near\": neither did, but the phone would ask the PC's model, which this measurement does not have; it counts as no.", ""]
    kinds = dict(text="the words in the text", alone="the name alone", near="near", no="no", novoice="no voice", unread="not read")
    text += table(["Net", "Reacted to", *kinds.values()], ([net, what, *(by[k] for k in kinds)] for (net, what), by in sorted(said.items())))
    if all_of.cpu:
        text += ["Processor seconds for one hour of sound, one thread on the machine of the test (the least of its tries; not the phone).", ""]
        text += table(["Net", "Seconds"], ([net, f"{min(s):.1f}"] for net, s in sorted(all_of.cpu.items())))
    text += [f"{len(about)} calls, {len(all_of.sets)} long sounds, {len(folders)} pieces, {all_of.twice} rows in more than one piece and the same in each." + (f" Left out, because there was none: {', '.join(left)}." if left else "")]
    os.makedirs(out, exist_ok=True)
    open(f"{out}/table.md", "w", encoding="utf-8").write("\n".join(text) + "\n")
    with open(f"{out}/results.json", "w", encoding="utf-8") as to:
        json.dump(dict(voices={"|".join(k): v for k, v in voices.items()}, near={"|".join(k): v for k, v in near.items()}, talk=talk,
                       said={"|".join(k): v for k, v in said.items()}, cpu=all_of.cpu, machines=all_of.machines), to, indent=1)
    print("\n".join(text))


def same(whole, *pieces):
    a, b, bad = Heard([whole]), Heard(pieces), 0
    for what, one, other in (("calls and their sound", a.about, b.about), ("understood without a room", a.clear, b.clear), ("limits", a.limits, b.limits),
                             *((f"calls, {n}", a.hits[n], b.hits[n]) for n in sorted({*a.nets, *b.nets})),
                             *((f"long sound {s}", a.sets[s], b.sets[s]) for s in sorted({*a.sets, *b.sets}))):
        apart = [k for k in sorted({*one, *other}) if one.get(k) != other.get(k)]
        bad += len(apart)
        rows = sum(len(v) for v in one.values()) if what.startswith("long") else len(one)
        print(f"{what}: {rows} rows" + (", all the same" if not apart else f", {len(apart)} DIFFER"))
        for k in apart[:10]:
            print("   ", k, "| whole:", str(one.get(k))[:300], "| pieces:", str(other.get(k))[:300])
    for name, one in (("the whole", a), ("the pieces", b)):
        for m in (*one.missing, *one.apart):
            bad += 1
            print(name, "lack or contradict:", m)
        print(name, "ran on", one.machines)
    raise SystemExit("NOT THE SAME" if bad else print("the same, row by row"))


if __name__ == "__main__":
    dict(count=count, same=same)[sys.argv[1]](*sys.argv[2:])
