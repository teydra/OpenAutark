// Notices a command that shows no sign of work (2.1.204, 23.12.2026). Until then a command that hung – on a question it asked,
// a lock, a dead connection – was noticed only when its time limit ended it, up to an hour later, and whoever waited on it
// waited as long. This is the one home of the rule, for background commands and for those a call waits on.
// - Signs of work: output; processor time or data read, written or sent anywhere in the command's processes; a process that
//   came or went. Without one for QUIET_MS the command is quiet: whoever started it hears that once, and nothing is stopped.
//   After a new sign it can be reported again, each time only after twice the silence: a server that is used now and then
//   would else wake its agent all day.
// - Measured on teydra-server: within a minute a sleeping command has 0 ms and 0 bytes, the quietest working one had 0 ms but
//   17,906 bytes. So a command is quiet only when both are nearly zero (CPU_MS, IO_BYTES a minute).
// - All processes are listed at most once a minute for all commands together, and only while one has shown nothing for a
//   minute. One already reported is looked at every QUIET_MS only, and one whose next report is further away less often, so a
//   server left alone costs next to nothing.
// - In the last minutes before a time limit that nobody chose (limitIn) each such command is looked at every minute: over five
//   minutes a short burst of work averages out, and it would live only if a neighbour happened to ask for a list in between.
//   For the same reason a look that comes early, for a neighbour, does not cut a command's minute in two (`from`).
// - When a time limit that nobody chose comes, the command goes on if it worked within QUIET_MS (works). That is judged by a
//   list made then: one of half a minute ago would end a command that has just gone on. Meanwhile nothing is reported – the
//   answer to the limit says it.
// - No list means no judgement. After the PC slept, the quiet time begins again; but that, or a first look that came late, is
//   no sign of work, so the last real one is kept apart (`worked`).
// - The first look only learns where the counts stand, so a report comes about 6 to 7 min after the last output.
// - A command that waits for memory (agents/heavy-queue.ts) has not started and is not watched yet.
// Owns: which commands are watched and when one is quiet. Never: ends a command, or says who hears it (builtin/command-news.ts).

import { familyOf, type UsageRow } from '../system/pc-usage.ts';

/** A look that comes later than this after it was due: the PC slept (as SLEEP_GAP_MS in stall-watch.ts). */
const SLEPT_MS = 60_000;
export const QUIET_MS = 5 * 60_000;
const EVERY_MS = 60_000;
/** At a time limit: how old a list may be, how often one is asked for while another company lists, and the pause between. */
const FRESH_MS = 3_000;
const LOOKS = 4;
const PAUSE_MS = 3_000;
/** All processes of a command together did less than this within a minute: no sign of work. */
const CPU_MS = 50;
const IO_BYTES = 1_000;

/** What was looked at: for how long nothing showed, in how many processes, and whether this PC tells the data they move. */
export interface Silence { ms: number; processes: number; data: boolean }
export interface QuietHears {
  /** It shows no sign of work – once, until it worked again. */
  quiet(silence: Silence): void;
  /** One that was reported shows a sign of work. */
  again(): void;
}
export interface Watched {
  /** Output came. */
  output(): void;
  /** A time limit that nobody chose comes in `ms`, and `works` will be asked then; undefined: none does. */
  limitIn(ms: number | undefined): void;
  /** Whether it showed a sign of work within the last QUIET_MS (its start counts as one); undefined: this PC cannot tell. */
  works(): Promise<boolean | undefined>;
  /** It ended. */
  end(): void;
}

export interface QuietDeps {
  now: () => number;
  /** All processes of this PC and when they were listed: not before `after`, without it a recent list will do. Undefined when
   *  that failed or another company lists right now. */
  list: (after?: number) => Promise<{ at: number; rows: readonly UsageRow[] } | undefined>;
  warn?: (message: string, data: Record<string, unknown>) => void;
  /** Shorter only in a test. */
  quietMs?: number;
  everyMs?: number;
}

/** `since`: its last sign of work, or when the looking began; `worked`: that sign alone, its start being the first; `seen`, `at`:
 *  its processes at the last look, and when that was; `from`: the look that the next one is compared with; `limit`: when its
 *  limit comes; `needs`: the silence its next report takes; `judged`: its limit is here. */
interface One { pid: number; hears: QuietHears; since: number; worked: number; seen?: Map<number, UsageRow>; at: number; from: number; limit?: number; told: boolean; needs: number; judged: boolean }

export class QuietCommands {
  private readonly deps: QuietDeps;
  private readonly quietMs: number;
  private readonly everyMs: number;
  private readonly watched = new Set<One>();
  /** Set while the looks go on; `due`: when the next one should come. */
  private timer?: NodeJS.Timeout;
  private due = 0;
  private looking?: Promise<void>;

  constructor(deps: QuietDeps) {
    this.deps = deps;
    this.quietMs = deps.quietMs ?? QUIET_MS;
    this.everyMs = deps.everyMs ?? EVERY_MS;
  }

  /** Watches a command that has just started, by its top process. */
  watch(pid: number, hears: QuietHears): Watched {
    const now = this.deps.now();
    const one: One = { pid, hears, since: now, worked: now, at: -Infinity, from: -Infinity, told: false, needs: this.quietMs, judged: false };
    this.watched.add(one);
    if (!this.timer) this.arm();
    return {
      output: () => this.sign(one, this.deps.now()),
      limitIn: (ms) => { one.limit = ms === undefined ? undefined : this.deps.now() + ms; },
      works: () => this.works(one),
      end: () => { this.watched.delete(one); },
    };
  }

  private arm(): void {
    this.due = this.deps.now() + this.everyMs;
    this.timer = setTimeout(() => void this.beat(), this.everyMs);
    this.timer.unref?.();
  }

  private async beat(): Promise<void> {
    const now = this.deps.now();
    if (!this.slept() && [...this.watched].some((one) => this.wants(one, now))) await this.look();
    this.timer = undefined;
    if (this.watched.size) this.arm();
  }

  /** It showed nothing for a minute; one already reported, or far from its next report, is asked less often, unless its limit
   *  comes soon. A little early counts: timers are not exact. */
  private wants(one: One, now: number): boolean {
    const left = (one.limit ?? -Infinity) - now;
    const every = left > 0 && left <= this.quietMs + this.everyMs ? this.everyMs : one.told ? this.quietMs : Math.min(this.quietMs, this.everyMs * one.needs / this.quietMs);
    return now - Math.max(one.since, one.from) >= 0.9 * every;
  }

  /** Whether the PC slept since the last look was due. Nothing could show meanwhile, so that time does not count: the quiet
   *  time begins again, and the last sign of work is as long ago as it was before. */
  private slept(): boolean {
    const now = this.deps.now();
    const gap = now - this.due;
    if (!this.timer || gap <= SLEPT_MS) return false;
    for (const one of this.watched) {
      one.since = now;
      one.worked = Math.min(now, one.worked + gap);
      one.at = Math.min(now, one.at + gap);
      one.from = Math.min(now, one.from + gap);
    }
    this.due = now + this.everyMs; // this gap is counted
    return true;
  }

  /** Lists the processes once and compares each command with its last look. Never throws. */
  private look(after?: number): Promise<void> {
    return this.looking ??= (async () => {
      try {
        const list = await this.deps.list(after);
        if (!list || this.slept()) return; // a list from before the sleep judges nobody
        for (const one of [...this.watched]) this.compare(one, list);
      } catch (error) {
        this.deps.warn?.('quiet commands not looked at', { error: String(error) });
      } finally { this.looking = undefined; }
    })();
  }

  private compare(one: One, { at, rows }: { at: number; rows: readonly UsageRow[] }): void {
    if (at <= one.at) return;
    const family = familyOf(rows, one.pid, one.seen?.values());
    if (!family.size) return; // not in this list: no judgement
    const { seen: before, from } = one;
    const works = before !== undefined && worked(before, family, Math.max(1, (at - from) / EVERY_MS));
    one.at = at;
    if (!before || works || at - from >= 0.9 * this.everyMs) { one.seen = family; one.from = at; }
    if (!before) one.since = Math.max(one.since, at);
    else if (works) this.sign(one, at);
    else if (!one.told && !one.judged && at - one.since >= one.needs) {
      one.told = true;
      one.needs *= 2;
      one.hears.quiet({ ms: at - one.since, processes: family.size, data: [...family.values()].some((row) => row.ioBytes !== undefined) });
    }
  }

  private sign(one: One, at: number): void {
    one.since = Math.max(one.since, at);
    one.worked = Math.max(one.worked, at);
    if (!one.told) return;
    one.told = false;
    one.hears.again();
  }

  /** Asked when a time limit runs out: one that showed nothing for QUIET_MS is looked at now. */
  private async works(one: One): Promise<boolean | undefined> {
    this.slept();
    const working = () => this.deps.now() - one.worked < this.quietMs;
    if (working()) return true;
    one.judged = true;
    try {
      const asked = this.deps.now() - FRESH_MS;
      for (let looks = 0; one.at < asked && looks < LOOKS && this.watched.has(one); looks++) {
        if (looks) await new Promise<void>((resolve) => { setTimeout(resolve, PAUSE_MS).unref?.(); });
        await this.look(asked);
      }
      if (working()) return true;
      return one.at < asked || this.deps.now() - one.since < this.quietMs ? undefined : false;
    } finally { one.judged = false; }
  }
}

/** Whether the command's processes did anything between two looks, `minutes` apart. */
function worked(before: Map<number, UsageRow>, now: Map<number, UsageRow>, minutes: number): boolean {
  if (before.size !== now.size) return true;
  let [cpu, io] = [0, 0];
  for (const [pid, row] of now) {
    const old = before.get(pid);
    if (!old || old.created !== row.created) return true;
    cpu += (row.cpuMs ?? 0) - (old.cpuMs ?? 0);
    io += (row.ioBytes ?? 0) - (old.ioBytes ?? 0);
  }
  return cpu >= CPU_MS * minutes || io >= IO_BYTES * minutes;
}
