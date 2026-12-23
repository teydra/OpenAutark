"""Writes the plan lines of a measurement in pieces that run side by side: what stands around the calls, the limits, the listening, the count.
Owns: which job takes which piece, and the list of what the table must hold. Never: a sound, a limit or a number.

cut.py choose <de|en|both> <most calls of a voice set> <hours of each archive> <name>=<artifact of train>[,...] <run> <pieces> <jobs for the limits> <units>...
cut.py final  <de|en|both> <most> <hours> <nets> <run> <pieces> <artifacts with their limits, + between> <units>...

<run> is a word nobody used before: every artifact ends with it, so that no job can take one of another run. With ground:<artifact> among
the units the first round falls away. "whole" instead of the number of pieces writes the same measurement as one job.
"""
import os, subprocess, sys


def split(*a):
    here = os.path.dirname(os.path.abspath(__file__))
    return subprocess.run([sys.executable, "-I", f"{here}/../../apps/android/hotword/split.py", *a], check=True, capture_output=True, text=True, encoding="utf-8").stdout.splitlines()


def lines(part, langs, most, hours, nets, run, pieces, limits, *units):
    head, out, turn = f"{part} {langs} {most} {hours}", [], 1
    given = [u for u in units if u.startswith("ground:")]
    if not given:
        out, turn, units = [f"1 ground {part} as:ground-{part}-{run}"], 2, (*units, f"ground:ground-{part}-{run}")
    names = nets.split(",")
    said = " ".join(units)
    if pieces == "whole":
        return out + [f"{turn} measure {head} {nets} {'-' if part == 'choose' else limits} {said} as:whole-{run}"]
    if part == "choose":
        n = min(int(limits), len(names))
        limits = "+".join(f"limits-{run}-{k + 1}" for k in range(n))
        out += [f"{turn} limits {head} {','.join(names[k::n])} {said} as:limits-{run}-{k + 1}" for k in range(n)]
        turn += 1
    out += [f"{turn} listen {head} {nets} {limits} {k + 1}/{pieces} {said} as:heard-{run}-{k + 1}" for k in range(int(pieces))]
    out += [f"{turn} cpu {nets} {next(u for u in units if u.startswith('ground:'))[7:]} as:cpu-{run}"]
    # what the table must hold: every voice set, the sentence, every long sound
    want = [u for u in units if not u.startswith("ground:")]
    if langs != "en":
        want += [split("sentence", part)[0].split("\t")[0], f"{part}-music"]
    want += [l.split()[0] for l in split("talk", part) if langs == "both" or f"-{langs}-" in l.split()[0]]
    heard = "+".join([*(f"heard-{run}-{k + 1}" for k in range(int(pieces))), f"cpu-{run}"])
    return out + [f"{turn + 1} count {','.join(want)} {heard} as:table-{run}"]


if __name__ == "__main__":
    sys.stdout.reconfigure(newline="\n")
    print("\n".join(lines(*sys.argv[1:])))
