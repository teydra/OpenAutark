// Over ADB too a phone an agent found locked is locked again afterwards (2.1.98, 22.12.2026; relock.ts holds the rule and the life
// signs). ADB has no app on the phone that could see to it, so a small watch does: a shell loop the step's own command starts beside
// it, and only while Android shows its lock screen. It outlives the cable, the Wi-Fi link and this PC (measured on Android 14, 16
// and 17: it runs on after `adb kill-server` and after a TCP disconnect). It waits a few seconds for this step to unlock the phone and
// goes when it did not, so a later unlock by the person is never taken for the agent's; then it locks the phone at the run's end or
// a minute after the last life sign, and goes as soon as the lock screen is back by itself.
// Owns: those shell commands and what they answered. Never: runs adb itself (adb.ts does), or unlocks anything.

import type { Timers } from '../../shared/flow/timers.ts';
import { shQuote } from './adb-args.ts';
import type { EventMap } from '../../shared/api/events.ts';
import { ENDED, HeldPhones } from './relock.ts';

/** The last life sign (seconds of /proc/uptime, which counts sleep too) or the word "over"; beside it, .pid: the one watch that counts. */
const SIGN = '/data/local/tmp/autark-relock';
const MARK = 'autark-relock';
/** Android's lock screen shows: the same fields adb-state.ts reads. Unreadable counts as gone, so the watch locks rather than leaves. */
const LOCKED = 'dumpsys -t 2 window policy | grep -qE "^ +showing=true|(mDreamingLockscreen|isKeyguardShowing|mShowingLockscreen|mKeyguardShowing|mKeyguardShowingAndNotOccluded)=true"';
const NOW = 'read -r t _ </proc/uptime; t=${t%.*}';
const SILENT_S = 60;
/** How long after a step the lock screen may take to go. */
const SETTLE_S = 5;

/** $1: the seconds in which this step may unlock the phone. A newer watch, or none any more in the file, ends it. */
const WATCH = `P=${SIGN}; echo $$ >$P.pid; ${NOW}; echo $t >$P
mine() { [ "$(cat $P.pid 2>/dev/null)" = $$ ]; }
n=0; while ${LOCKED}; do n=$((n+1)); [ $n -gt $1 ] && break; sleep 1; mine || exit; done
if [ $n -le $1 ]; then while mine; do
${LOCKED} && break
s=$(cat $P); ${NOW}
if [ "$s" = over ] || [ $((t-s)) -ge ${SILENT_S} ]; then input keyevent KEYCODE_SLEEP; break; fi
sleep 3
done; fi
mine && rm -f $P $P.pid`;
/** The watch still runs. */
const WATCHED = `P=${SIGN}; kill -0 "$(cat $P.pid 2>/dev/null)" 2>/dev/null`;
const ALIVE = `${WATCHED} && { ${NOW}; echo $t >$P.new && mv -f $P.new $P; echo ${MARK}; }; true`; // renamed: the watch never reads it empty
/** Locked here at once; the watch does it where the step's unlock is still on its way. */
const OVER = `${WATCHED} && { echo over >$P; ${LOCKED} || input keyevent KEYCODE_SLEEP; }; true`;

export class AdbRelock {
  private readonly shell: (device: string, command: string) => Promise<string>;
  private readonly held: HeldPhones;

  constructor(shell: (device: string, command: string) => Promise<string>, timers: Timers) {
    this.shell = shell;
    this.held = new HeldPhones(timers);
  }

  /** The step's command with the watch before it; `ms`: how long the step itself takes. */
  watched(command: string, ms = 0): string {
    return `if ${LOCKED}; then nohup setsid sh -c ${shQuote(WATCH)} ${MARK} ${Math.ceil(ms / 1000) + SETTLE_S} >/dev/null 2>&1 </dev/null & echo ${MARK}; fi; ${command}`;
  }

  /** What that command said: from the first step on a locked phone its run holds it, and so does each later one while it is held. */
  after(device: string, job: string, said = ''): void {
    if (!said.includes(MARK) && !this.held.has(device)) return;
    this.held.hold(device, job, async () => (await this.shell(device, ALIVE)).includes(MARK));
  }

  /** The run is really over: the phones it held are locked. One that is not reached now locks by its watch. */
  over(run: EventMap['run.upserted']): void {
    if (ENDED.has(run?.status)) for (const device of this.held.over(run.id)) void this.shell(device, OVER).catch(() => undefined);
  }

  close(): void { this.held.close(); }
}
