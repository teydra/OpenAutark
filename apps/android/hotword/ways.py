"""How often a net misses the words for each way people say them, beside how often it reacts to nothing at the same limit.
Owns: the ways, each one fixed spelling in espeak's signs; speaking them; the table.
Never: a voice that trained a net or that belongs to the final test (split.py), or a limit of its own: those come from measure.py.

ways.py names                                                   the ways, one a line
ways.py speak <way> <voice folder> <first speaker> <after the last> <count> <out folder>   way-<way>-yes.pcm and .npy, as speak.py does
ways.py table <work> <out folder> <results of tally.py>...    from work/about/*.tsv and work/scores/<net>.tsv: ways.md and ways.tsv

All ways, the German ones too, are said by English voices: no German voice is left for the choice that says given signs. So they
use only signs that English has, and the German r before the k is swallowed, as most Germans do.
"""
import collections, glob, json, os, sys
import numpy as np

EVEN, RATE = (.85, 1.15), 16000
# way: how the table calls it, "hey" with what stands before the name, the name, the pace (1 is the voice's own), shortest and longest in seconds
WAYS = {
    "en-AW-tark": ("AW-tark", "hˈeɪ ", "ˈɔːtɑːɹk", EVEN, .35, 1.35),
    "en-AH-tark": ("AH-tark", "hˈeɪ ", "ˈɑːtɑːɹk", EVEN, .35, 1.35),
    "en-oh-TARK": ("oh-TARK", "hˈeɪ ", "oʊtˈɑːɹk", EVEN, .35, 1.35),
    "en-ow-TARK": ("ow-TARK", "hˈeɪ ", "aʊtˈɑːɹk", EVEN, .35, 1.35),
    "en-OW-tah-kuh": ("OW-tah-kuh", "hˈeɪ ", "ˈaʊtɑːkə", EVEN, .35, 1.35),
    "en-ow-TAR-kee": ("ow-TAR-kee", "hˈeɪ ", "aʊtˈɑːɹki", EVEN, .35, 1.35),
    "de-AU-tak": ("German, plain, AU-tahk", "hˈeɪ ", "ˈaʊtɑːk", EVEN, .35, 1.35),
    "de-au-TAK": ("German, plain, au-TAHK", "hˈeɪ ", "aʊtˈɑːk", EVEN, .35, 1.35),
    "de-no-au": ("German, no Au: Hey Tark", "hˈeɪ", "tˈɑːɹk", (.75, 1.05), .28, 1.35),
    "de-hurried": ("German, hurried: He Au-da", "hˈɛ ", "ˈaʊɾɑː", (.6, .85), .22, .7),
    "de-slow": ("German, slow: Heey ... Autaak", "hˈeɪ, ", "ˈaʊtɑːk", (1.2, 1.7), .85, 1.5),
}


class Voice:
    """A Piper voice that says given signs, and refuses one it does not know: Piper itself leaves such a sign out without a word."""

    def __init__(self, folder):
        from speak import engine
        self.voice, self.how = engine(folder, include_alignments=True)
        self.many = self.voice.config.num_speakers > 1

    def text(self, text):
        return [p for line in self.voice.phonemize(text) for p in line]

    def check(self, signs, learned=()):
        """learned: sentences in the voice's language. A sign that is on its list but never in them was hardly trained."""
        listed, used = set(self.voice.config.phoneme_id_map), {p for t in learned for p in self.text(t)} or set(signs)
        if set(signs) - listed or set(signs) - used:
            raise ValueError(f"signs not on the voice's list: {sorted(set(signs) - listed)}, never in its language: {sorted(set(signs) - used)}")

    def say(self, head, tail, who, pace, size, noise, wide):
        """The sound at 16 kHz, and the sample in it where head ends. size: as in speak.py, a smaller or larger person."""
        from scipy.signal import resample_poly
        how = self.how(speaker_id=who if self.many else None, length_scale=float(pace), noise_scale=float(noise), noise_w_scale=float(wide))
        sound, lengths = self.voice.phoneme_ids_to_audio(self.voice.phonemes_to_ids(head + tail), how, include_alignments=True)
        rate = round(self.voice.config.sample_rate * size / 50)
        ends = np.cumsum(lengths) * (RATE // 50) / rate
        # the ids are ^ _ and then each sign with a _ after it
        return resample_poly(sound, RATE // 50, rate).astype(np.float32), int(ends[min(len(ends) - 1, 1 + 2 * len(head))]), int(ends[1])


def speak(way, folder, first, last, count, out):
    from speak import Dry
    from words import EN
    rng, voice = np.random.default_rng(sum(map(ord, way))), Voice(folder)
    _, hey, name, pace, least, most = WAYS[way]
    head, then = list(hey + name), [voice.text(t) for t in EN["then"]]
    voice.check(head, EN["then"] + EN["other"])
    yes, lost = Dry(out, f"way-{way}-yes"), 0
    for k in range(int(count)):
        who = int(first) + k % (int(last) - int(first))  # every speaker equally often
        for _ in range(30):
            tail = [",", " "] + then[rng.integers(len(then))] if k // (int(last) - int(first)) % 2 else ["."]  # each second time they talk on
            sound, end, begin = voice.say(head, tail, who, rng.uniform(*pace), 1, rng.uniform(.3, .8), rng.uniform(.2, .9))
            if least < (end - begin) / RATE < most:
                yes.add(sound, end, who)
                break
        else:
            lost += 1
    yes.close()
    print(way, "never of a usable length:", lost, "of", count, flush=True)
    if lost > int(count) / 20:
        raise RuntimeError(f"{way}: too few calls of a usable length")


def spread(missed, said):
    """Half the 95% range of a share. A speaker's calls, and one call in several rooms, fail together: so it is reckoned from
    speaker to speaker, and never smaller than for that many calls that have nothing to do with each other. said: (calls, takes)"""
    m, n = np.array(list(missed), float), np.array([s[1] for s in said], float)
    p, own = m.sum() / n.sum(), sum(s[0] for s in said)
    between = np.sum((m - p * n) ** 2) / n.sum() ** 2 * len(n) / max(1, len(n) - 1)
    q = (p * own + 2) / (own + 4)
    return 1.96 * np.sqrt(max(between, q * (1 - q) / (own + 4)))


def table(work, out, *results):
    from tally import EARLY, LATE, NAMES, SOFT, lines
    names = {**NAMES, **SOFT}
    about = {l[0]: l for path in sorted(glob.glob(f"{work}/about/*.tsv")) for l in lines(path)}
    wrong = {}  # net@limit's name: (limit, wrong ones, hours), over all talk and music the limits were chosen by
    for path in results:
        found = collections.defaultdict(lambda: [0., 0])
        for by in json.load(open(path))["talk"].values():
            for net, (much, ear, _) in by.items():
                found[net][0] += much
                found[net][1] += ear
        for net, (much, ear) in found.items():
            name, value = net.rsplit("-", 1)
            if wrong.setdefault(name, (float(value), ear, much))[0] != float(value):
                raise ValueError(f"{name} has two limits in {results}")
    nets = sorted((p[:-4] for p in os.listdir(f"{work}/scores")), key=lambda n: (n != "old", n))
    missed = collections.defaultdict(lambda: collections.Counter())  # (limit's name, net, way, surroundings): speaker -> missed
    said = collections.defaultdict(lambda: collections.Counter())  # (way, surroundings): speaker -> calls
    for _, name, who, _, how, *_ in about.values():
        said[name[4:], how][who] += 1
    for net in nets:
        hits, seen = collections.defaultdict(list), set()
        for clip, at, score in lines(f"{work}/scores/{net}.tsv"):
            if at == "length":
                seen.add(clip)
            else:
                hits[clip].append((int(at), float(score)))
        if seen != set(about):
            raise ValueError(f"{net} heard {len(seen)} of {len(about)} calls")
        for limit in ("lit", "locked"):
            value = wrong[f"{net}@{limit}"][0]
            for clip, (_, name, who, _, how, end, *_) in about.items():
                first = next((at for at, score in hits[clip] if score >= value), None)  # as in tally.py: the first hit counts
                if first is None or not -EARLY * RATE <= first - int(end) <= LATE * RATE:
                    missed[limit, net, name[4:], how][who] += 1
    hows, text = [h for h in names if any(k[1] == h for k in said)], []
    for limit, state in (("lit", "screen on"), ("locked", "locked")):
        for title, these in [("all surroundings together", hows)] + ([(names[h], [h]) for h in hows] if len(hows) > 1 else []):
            text += ["", f"## Missed at the limit for \"{state}\", {title}", "",
                     "Missed calls = share ± half its 95% range · **the net's wrong wakes an hour at this very limit**. By the ear alone, before the text check.", "",
                     "| Way | Calls | " + " | ".join(f"{n} at {wrong[f'{n}@{limit}'][0]:.2f}" for n in nets) + " |", "|---" * (2 + len(nets)) + "|"]
            for way in WAYS:
                whos = sorted({w for h in these for w in said[way, h]})
                if not whos:
                    continue
                many = [(max(said[way, h][w] for h in these), sum(said[way, h][w] for h in these)) for w in whos]
                cells = []
                for net in nets:
                    m, (_, ear, much) = [sum(missed[limit, net, way, h][w] for h in these) for w in whos], wrong[f"{net}@{limit}"]
                    cells.append(f"{sum(m)} = {100 * sum(m) / sum(t for _, t in many):.1f}% ± {100 * spread(m, many):.1f} · **{ear / much:.1f}/h**")
                text.append(f"| {WAYS[way][0]} | {sum(t for _, t in many)} | " + " | ".join(cells) + " |")
    text += ["", f"Wrong wakes counted over {', '.join(sorted({f'{w[2]:.1f}' for w in wrong.values()}))} hours of talk and music."]
    os.makedirs(out, exist_ok=True)
    open(f"{out}/ways.md", "w", encoding="utf-8").write("\n".join(text[1:]) + "\n")
    with open(f"{out}/ways.tsv", "w", encoding="utf-8") as to:
        to.write("limit\tnet\tway\taround\tcalls\tmissed\twrong an hour\n")
        for limit in ("lit", "locked"):
            for net in nets:
                for (way, how), who in said.items():
                    _, ear, much = wrong[f"{net}@{limit}"]
                    to.write(f"{limit}\t{net}\t{way}\t{how}\t{sum(who.values())}\t{sum(missed[limit, net, way, how].values())}\t{ear / much:.3f}\n")
    print("\n".join(text))


if __name__ == "__main__":
    if sys.argv[1] == "names":
        print("\n".join(WAYS))
    else:
        dict(speak=speak, table=table)[sys.argv[1]](*sys.argv[2:])
