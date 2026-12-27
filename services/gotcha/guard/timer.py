"""One run of the brake of stage 1, for a timer on Windows. It opens no window and leaves a trace of everything.

    pythonw -I timer.py --state <folder> [--minutes 5] -- <command ...>     the command that starts by-login.mjs; --failures <n> is added

<folder>/log.txt      one line for every run
<folder>/state.json   the last good run and how many failed since
<folder>/alarm/       a new file for each thing somebody has to know: it closed or opened, runs fail, or runs were missing.
                      Whoever watches this folder (in Autark: a task with `when: {folder: ...}`) hears of it.
"""
import datetime
import json
import os
import subprocess
import sys

TOLD_AT = (2, 12)  # failed runs in a row: after 10 minutes, after an hour, then every 6 hours
EVERY = 72
LIMIT = 290  # seconds for one run. It looks again and again while a limit is near, and ends before the next one starts


def told(failures):
    return failures in TOLD_AT or (failures > 0 and failures % EVERY == 0)


def one_run(folder, command, minutes=5, run=subprocess.run, now=None):
    now = now or datetime.datetime.now(datetime.timezone.utc)
    os.makedirs(os.path.join(folder, "alarm"), exist_ok=True)
    state_file = os.path.join(folder, "state.json")
    try:
        with open(state_file, encoding="utf-8") as f:
            state = json.load(f)
        failures, last = int(state["failures"]), datetime.datetime.fromisoformat(state["run"])
    except FileNotFoundError:
        state, failures, last = {}, 0, None
    except (ValueError, KeyError, TypeError):  # a torn file: count as if runs had failed, that is the careful side
        state, failures, last = {}, 2, None

    try:
        r = run([*command, "--failures", str(failures)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                timeout=LIMIT, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        code = r.returncode
        text = r.stdout.replace(b"\0", b"").decode("utf-8", "replace").strip()  # wsl.exe itself speaks UTF-16
    except subprocess.TimeoutExpired:
        code, text = 1, "FAILED: no end after %d seconds" % LIMIT
    except OSError as error:
        code, text = 1, "FAILED: %s" % error
    text = " | ".join(text.split("\n"))[-600:] or "FAILED: ended with %s and no word" % code

    good = code in (0, 10)
    failures = 0 if good else failures + 1
    alarms = []
    gap = (now - last).total_seconds() / 60 if last else 0
    if gap > 3 * minutes:
        alarms.append("missing-runs: nobody braked for %d minutes, since %s. The computer was off, asleep, or nobody was signed in." % (gap, last.isoformat(timespec="seconds")))
    if code == 10:
        alarms.append("switched: " + text)
    if good and state.get("failures", 0) >= TOLD_AT[0]:
        alarms.append("works-again: after %d failed runs. %s" % (state["failures"], text))
    if told(failures):
        alarms.append("failing: %d runs in a row. Last good run: %s. %s" % (failures, state.get("good") or "none", text))
    elif code == 12 and "(changed now)" in text:
        alarms.append("closed-blind: " + text)

    stamp = now.isoformat(timespec="seconds")
    log = os.path.join(folder, "log.txt")
    if os.path.exists(log) and os.path.getsize(log) > 1_000_000:
        os.replace(log, os.path.join(folder, "log-old.txt"))
    with open(log, "a", encoding="utf-8") as f:
        f.write("%s %s %s\n" % (stamp, code, text))
    for i, alarm in enumerate(alarms):
        with open(os.path.join(folder, "alarm", "%s-%d-%s.txt" % (now.strftime("%Y%m%d-%H%M%S"), i, alarm.split(":")[0])), "w", encoding="utf-8") as f:
            f.write(alarm + "\n")
    with open(state_file + ".new", "w", encoding="utf-8") as f:
        json.dump({"run": now.isoformat(), "failures": failures, "good": stamp if good else state.get("good"), "said": text}, f)
    os.replace(state_file + ".new", state_file)
    return code


if __name__ == "__main__":
    args = sys.argv[1:]
    at = args.index("--")
    own = dict(zip(args[:at:2], args[1:at:2]))
    sys.exit(0 if one_run(own["--state"], args[at + 1:], float(own.get("--minutes", 5))) in (0, 10) else 1)
