// One admission queue for the dispatcher's main and split turns, before routing and engine startup.
// Under memory pressure, never stop running work and never stall the whole runtime: if no turn
// holds admission, start one. A parent holding agents.split(wait: true) can start an awaited
// part even under pressure, one split at a time (split turns cannot themselves wait this way).
// 08.12.2026 (Stanislaus: "das muss wirklich darum voll kämpfen, dass die Agenten weiterarbeiten können"; 07.12.2026 turns
// waited 53 agent-hours, up to 90 min each, and the app died at 18:36 with Windows' commit charge used up):
// - short memory is available RAM below the headroom, Windows' commit still available below commitHeadroom, or the
//   system's own pressure signal on Linux/macOS (system/memory-reading.ts);
// - before any turn waits, Autark frees its own memory (relieve: idle engine processes, hidden browser tabs –
//   agents/memory-relief.ts), at most every RELIEF_MS, and checks the queue again the moment that is done;
// - a waiting turn starts by itself as soon as memory is back (re-check every RECHECK_MS, never a timeout that drops it);
//   past LONG_WAIT_MS its live line says so in plain words with the biggest apps, and the log's warn puts a Memory line
//   into STATUS.md, which every agent's prompt shows.
// 10.12.2026 (3.4.56: 40 turns at work, the runtime's one thread so far behind that engines timed out connecting to
// Autark's tools): the same queue also holds a further turn while Autark itself is behind ('busy': BUSY_FLOOR turns at
// work and the event loop late, system/loop-lag.ts) – never a person's turn, and none longer than BUSY_MAX_MS.
// A turn a person waits on goes before the others, whatever holds the queue.
// Owns: deciding when the next dispatched turn may start (this PC's memory, Autark's own lateness), and asking for relief.
// Never: selects engines, caps engine memory, stops a running turn or closes another program.
import { totalmem } from 'node:os';
import { MemoryReadings, appText, type HeavyApp } from '../system/memory-reading.ts';

const MIB = 1024 ** 2;
// A cold Claude CLI was measured around 290–350 MiB of RAM, and it takes more in Windows commit. Debit recent starts until
// the OS reading is likely to reflect them: START_COST where the commit limit is known, RAM_START_COST where only RAM is
// read (Linux, macOS, headless Windows).
const START_COST = 420 * MIB;
const RAM_START_COST = 350 * MIB;
const START_WINDOW_MS = 5000;
const RECHECK_MS = 3000;

/** Autark is behind: this many turns at work or more, and its event loop this late … */
export const BUSY_FLOOR = 8;
export const BUSY_LAG_MS = 300;
/** … counting this much lateness still to come for each start of the last START_WINDOW_MS. */
const BUSY_START_MS = 30;
/** A turn held because Autark is busy starts after this long anyway, one per recheck. */
export const BUSY_MAX_MS = 4 * 60_000;

export function startHeadroom(totalBytes: number): number {
  return Math.max(1536 * MIB, Math.ceil(totalBytes * 0.15));
}

/**
 * Windows: below this much commit still available no further turn starts – 10 % of the commit LIMIT (RAM plus page file, not
 * physical RAM), at least 1 GiB. An allocation Windows refuses kills programs although RAM looks free
 * (system/memory-reading.ts), and running engines and tools still grow after the last start. 08.12.2026: 1 GiB on
 * teydra-server held only at 96 % (peak 96.7 %).
 */
export function commitHeadroom(limitBytes: number): number {
  return Math.max(1024 * MIB, Math.ceil(limitBytes * 0.1));
}

/** While memory is short Autark frees its own (agents/memory-relief.ts) at most this often. */
export const RELIEF_MS = 60_000;
/** A turn waiting this long says so in its live line, again every such step, and the first one of a wait tells the log (STATUS.md Memory). */
export const LONG_WAIT_MS = 5 * 60_000;

export interface MemoryDeps {
  free: () => number;
  now: () => number;
  headroom: number;
  enabled: () => boolean;
  waitingForSplit: (splitId: string) => boolean;
  schedule: (check: () => void) => () => void;
  /** Windows: commit still available in bytes (cached reading); undefined elsewhere or unknown. */
  commit?: () => number | undefined;
  /** Windows: the commit limit in bytes, from the same reading as commit(); commitHeadroom(limit) stays free. */
  commitLimit?: () => number | undefined;
  /** Windows: the share of the commit limit in use, 0..1 (the status line). */
  commitUsed?: () => number | undefined;
  /** Linux/macOS: the system already reclaims hard (PSI, macOS critical level). */
  pressured?: () => boolean;
  /** How late the runtime's event loop is in milliseconds (system/loop-lag.ts); undefined while unknown. */
  lag?: () => number | undefined;
  /**
   * Autark frees its own memory (idle engine processes, hidden browser tabs) – before any turn waits, at most every RELIEF_MS.
   * Resolves with what it freed in words ("2 idle engine processes"), or undefined when nothing went.
   */
  relieve?: () => Promise<string | undefined | void>;
  /** A wait passed LONG_WAIT_MS for the first time since the queue was last empty – a bare trigger (the state is in state()). */
  longWait?: () => void;
  /** The heaviest other programs (cached; may be undefined until read). */
  apps?: () => HeavyApp[] | undefined;
}

export interface SystemTurnMemoryOptions {
  /** All readings come from here (system/memory-reading.ts); without it one of its own (no Windows commit without main's reading). */
  readings?: MemoryReadings;
  relieve?: MemoryDeps['relieve'];
  longWait?: MemoryDeps['longWait'];
  apps?: MemoryDeps['apps'];
  lag?: MemoryDeps['lag'];
}

export function systemTurnMemory(enabled: MemoryDeps['enabled'], waitingForSplit: MemoryDeps['waitingForSplit'], options: SystemTurnMemoryOptions = {}): MemoryDeps {
  const total = totalmem();
  const { readings = new MemoryReadings({ platform: process.platform, now: () => performance.now() }), ...rest } = options;
  return {
    free: () => readings.available(),
    commit: () => readings.commit(),
    commitLimit: () => readings.commitLimit(),
    commitUsed: () => readings.commitUsed(),
    pressured: () => readings.pressured(),
    now: () => performance.now(),
    headroom: startHeadroom(total),
    enabled,
    waitingForSplit,
    schedule: (check) => {
      const timer = setTimeout(check, RECHECK_MS);
      timer.unref?.();
      return () => clearTimeout(timer);
    },
    ...rest,
  };
}

/** Why a turn may not start now: available RAM, Windows' commit, the system's own pressure signal (Linux/macOS), or Autark itself being behind. */
export type MemoryShort = 'ram' | 'commit' | 'pressure' | 'busy';

interface Admission {
  runId: string;
  split?: { splitId: string; parentRunId: string };
  /** A person waits on this turn: first in the queue, and never held because Autark is busy. */
  person?: boolean;
  signal: AbortSignal;
}

type Release = () => void;
export interface WaitNote {
  freeMiB: number;
  reservedMiB: number;
  targetMiB: number;
  /** Windows: commit still available. */
  commitFreeMiB?: number;
  /** Linux/macOS: the system reported memory pressure. */
  pressured?: true;
  /** Which limit holds the turn (short()); the texts and thresholds read it from here. */
  short?: MemoryShort;
  /** 'busy': the event loop's lateness and the turns at work. */
  lagMs?: number;
  atWork?: number;
  /** Set on the later reports of a long wait (LONG_WAIT_MS steps). */
  waitedMs?: number;
  /** What Autark's relief freed during this wait, when it freed anything. */
  relieved?: string;
  /** The heaviest other programs, when known. */
  apps?: HeavyApp[];
}

/** The gate's waits now (root/status.ts Memory line). */
export interface MemoryWaitState {
  waiting: number;
  /** How long the oldest waiting turn waits. */
  waitedMs: number;
  freeMiB: number;
  commitFreeMiB?: number;
  /** Windows: percent of the commit limit in use. */
  commitUsedPct?: number;
  pressured?: true;
  /** Which limit holds the turns (short()). */
  short?: MemoryShort;
  /** What Autark's relief freed during this wait (agents/memory-relief.ts), when it freed anything. */
  relieved?: string;
  apps?: HeavyApp[];
}

interface Waiter {
  turn: Admission;
  cancel: () => void;
  resolve: (release?: Release) => void;
  report: (note: WaitNote) => void;
  at: number;
  /** LONG_WAIT_MS steps already told. */
  told: number;
}

interface Reading { free: number; commit?: number; commitLimit?: number; pressured: boolean }

export class TurnMemoryGate {
  private readonly queue = new Set<Waiter>();
  private readonly active = new Map<string, { startedAt: number; split: boolean; person: boolean }>();
  /** When a turn last started only because it had waited BUSY_MAX_MS. */
  private overdueAt?: number;
  private stopCheck?: () => void;
  private reliefAt?: number;
  private longTold = false;
  private last?: Reading;
  private lastShort?: MemoryShort;
  /** What the last relief freed; a wait that begins more than RELIEF_MS after it no longer names it. */
  private relieved?: string;

  private readonly deps: MemoryDeps;

  constructor(deps: MemoryDeps) { this.deps = deps; }

  /** Resolves with a release function on admission, or undefined if cancelled before starting. */
  async acquire(turn: Admission, report: (note: WaitNote) => void): Promise<Release | undefined> {
    if (turn.signal.aborted) return;
    const { promise, resolve } = Promise.withResolvers<Release | undefined>();
    const cancel = () => {
      this.queue.delete(waiter);
      resolve(undefined);
      this.drain();
    };
    const waiter: Waiter = { turn, resolve, cancel, report, at: this.deps.now(), told: 0 };
    if (!this.queue.size && (this.reliefAt === undefined || waiter.at - this.reliefAt >= RELIEF_MS || waiter.at < this.reliefAt)) this.relieved = undefined;
    this.queue.add(waiter);
    turn.signal.addEventListener('abort', cancel, { once: true });
    const note = this.drain();
    if (note && this.queue.has(waiter)) report(note);
    return promise;
  }

  /** The waits now; undefined while no turn waits. */
  state(): MemoryWaitState | undefined {
    if (!this.queue.size) return undefined;
    const now = this.deps.now();
    const oldest = Math.min(...[...this.queue].map((waiter) => waiter.at));
    const last = this.last;
    const waitedMs = Math.max(0, now - oldest);
    const apps = waitedMs >= LONG_WAIT_MS ? this.deps.apps?.() : undefined; // the process list is read only for long waits
    let used: number | undefined;
    try { used = this.deps.commitUsed?.(); } catch { used = undefined; }
    return {
      waiting: this.queue.size, waitedMs, freeMiB: Math.round((last?.free ?? 0) / MIB),
      ...(last?.commit !== undefined ? { commitFreeMiB: Math.round(last.commit / MIB) } : {}),
      ...(used !== undefined ? { commitUsedPct: Math.round(used * 1000) / 10 } : {}),
      ...(last?.pressured ? { pressured: true as const } : {}),
      ...(this.lastShort ? { short: this.lastShort } : {}),
      ...(this.relieved ? { relieved: this.relieved } : {}),
      ...(apps?.length ? { apps } : {}),
    };
  }

  private read(): Reading {
    let commit: number | undefined;
    let commitLimit: number | undefined;
    let pressured = false;
    try { commit = this.deps.commit?.(); commitLimit = this.deps.commitLimit?.(); } catch { commit = undefined; }
    try { pressured = this.deps.pressured?.() === true; } catch { pressured = false; }
    this.last = { free: this.deps.free(), ...(commit !== undefined ? { commit, commitLimit } : {}), pressured };
    return this.last;
  }

  /**
   * Why one more start on top of `reserved` does not fit, or undefined when it does: RAM, Windows commit or the system's own
   * pressure signal. The one place the thresholds are compared – the live line and STATUS.md read its answer (WaitNote.short).
   */
  private short(reading: Reading, reserved: number): MemoryShort | undefined {
    if (reading.commit !== undefined && reading.commit - reserved < commitHeadroom(reading.commitLimit ?? 0)) return 'commit';
    if (reading.free - reserved < this.deps.headroom) return 'ram';
    return reading.pressured ? 'pressure' : undefined;
  }

  private lag(): number | undefined {
    try { return this.deps.lag?.(); } catch { return undefined; }
  }

  /** Autark is behind: many turns at work and its one thread late, counting what the newest `starts` do not show yet. */
  private busy(starts: number): boolean {
    if (this.active.size < BUSY_FLOOR) return false;
    const lag = this.lag();
    return lag !== undefined && lag + starts * BUSY_START_MS >= BUSY_LAG_MS;
  }

  /** The turn's own person, or the one its awaiting parent works for. */
  private forPerson({ person, split }: Admission): boolean {
    return person === true || Boolean(split && this.active.get(split.parentRunId)?.person && this.deps.waitingForSplit(split.splitId));
  }

  /** The oldest turn a person waits on, else the oldest. */
  private head(): Waiter | undefined {
    for (const waiter of this.queue) if (this.forPerson(waiter.turn)) return waiter;
    return this.queue.values().next().value;
  }

  /** Autark frees its own memory first (at most every RELIEF_MS); the queue is checked again as soon as it is done. */
  private relieve(now: number): void {
    if (!this.deps.relieve || (this.reliefAt !== undefined && now - this.reliefAt < RELIEF_MS && now >= this.reliefAt)) return;
    this.reliefAt = now;
    let done: Promise<string | undefined | void>;
    try { done = this.deps.relieve(); } catch { return; }
    void done.then((freed) => {
      if (typeof freed === 'string' && freed) this.relieved = freed;
      if (this.queue.size) this.drain();
    }, () => undefined);
  }

  private drain(): WaitNote | undefined {
    this.stopCheck?.();
    this.stopCheck = undefined;
    if (!this.queue.size) { this.longTold = false; return; }
    const enabled = this.deps.enabled();
    const now = this.deps.now();
    const reading = enabled ? this.read() : undefined;
    const cost = reading?.commit !== undefined ? START_COST : RAM_START_COST;
    let reserved = 0;
    let starts = 0;
    let splitActive = false;
    for (const active of this.active.values()) {
      if (now - active.startedAt < START_WINDOW_MS) { reserved += cost; starts += 1; }
      splitActive ||= active.split;
    }
    if (reading && this.short(reading, reserved)) this.relieve(now);
    while (this.queue.size) {
      let next = this.head();
      if (!next) break;
      let held = Boolean(reading && this.active.size && this.short(reading, reserved));
      let overdue = false;
      if (reading && !held && !this.forPerson(next.turn) && this.busy(starts)) {
        // Waited long enough: it starts anyway, one per recheck so they do not all arrive at once.
        overdue = now - next.at >= BUSY_MAX_MS && (this.overdueAt === undefined || now - this.overdueAt >= RECHECK_MS);
        held = !overdue;
      }
      if (held) {
        // Skip unrelated waiters only for a dependency of a live parent. A held part must
        // never be the reason its parent cannot finish and give somebody else a turn.
        next = splitActive ? undefined : [...this.queue].find(({ turn: { split } }) =>
          split && this.active.has(split.parentRunId) && this.deps.waitingForSplit(split.splitId));
        if (!next) break;
      }
      const { turn, cancel, resolve } = next;
      this.queue.delete(next);
      turn.signal.removeEventListener('abort', cancel);
      this.active.set(turn.runId, { startedAt: now, split: Boolean(turn.split), person: this.forPerson(turn) });
      if (overdue) this.overdueAt = now;
      reserved += cost;
      starts += 1;
      splitActive ||= Boolean(turn.split);
      resolve(() => { if (this.active.delete(turn.runId)) this.drain(); });
    }
    if (!this.queue.size) { this.longTold = false; this.lastShort = undefined; return; }
    this.stopCheck = this.deps.schedule(() => this.drain());
    this.lastShort = reading ? this.short(reading, reserved) ?? (this.busy(starts) ? 'busy' : undefined) : undefined;
    const note: WaitNote = {
      freeMiB: Math.round((reading?.free ?? 0) / MIB), reservedMiB: reserved / MIB, targetMiB: Math.round(this.deps.headroom / MIB),
      ...(reading?.commit !== undefined ? { commitFreeMiB: Math.round(reading.commit / MIB) } : {}),
      ...(reading?.pressured ? { pressured: true as const } : {}),
      ...(this.lastShort ? { short: this.lastShort } : {}),
      ...(this.lastShort === 'busy' ? { lagMs: this.lag(), atWork: this.active.size } : {}),
    };
    this.tellLong(now, note);
    return note;
  }

  /** Each waiter past another LONG_WAIT_MS step hears it (its live line); the first of a wait tells longWait (the log, STATUS.md). */
  private tellLong(now: number, note: WaitNote): void {
    let first = false;
    for (const waiter of this.queue) {
      const steps = Math.floor((now - waiter.at) / LONG_WAIT_MS);
      if (steps <= waiter.told) continue;
      waiter.told = steps;
      if (!this.longTold) { this.longTold = true; first = true; }
      const apps = this.deps.apps?.();
      const long: WaitNote = { ...note, waitedMs: now - waiter.at, ...(this.relieved ? { relieved: this.relieved } : {}), ...(apps?.length ? { apps } : {}) };
      try { waiter.report(long); } catch { /* the turn's line only */ }
    }
    if (first) { try { this.deps.longWait?.(); } catch { /* best effort */ } }
  }
}

/**
 * The live line of a turn that waits long – plain words for the person (07.12.2026: "Waiting on memory" for an hour said nothing).
 * "Waiting 12 min for free memory – the PC where it works is full (0.8 GB free). Autark closed 2 idle engine processes. It starts by itself.
 * Closing chrome (2.4 GB) would help." The GB are those of the limit that holds the turn (WaitNote.short); Autark's own relief is
 * named only when it freed something during this wait.
 */
/**
 * The gate's wait words for a turn held and not started – the status line (dispatch-runs.ts), the live card and the call voice
 * (calls/live/digest.ts) and the long-wait line below read them here (11.12.2026: three copies, one table). `line` is the
 * status text, `why` the reason as a sentence.
 */
export const QUEUE_WORDS: Record<'memory' | 'busy', { line: string; why: string }> = {
  memory: { line: 'Waiting for available memory', why: 'this PC is short of free memory' },
  busy: { line: 'Waiting – Autark is busy', why: 'Autark is busy with many turns on the PC where it works' },
};

export function longWaitLine(note: WaitNote): string {
  const minutes = Math.max(1, Math.round((note.waitedMs ?? 0) / 60_000));
  if (note.short === 'busy') return `Waiting ${minutes} min – ${QUEUE_WORDS.busy.why}. It starts by itself.`;
  const freeMiB = note.short === 'commit' && note.commitFreeMiB !== undefined ? note.commitFreeMiB : note.freeMiB;
  const free = note.short === 'pressure' ? '' : ` (${(Math.max(0, freeMiB) / 1024).toFixed(1)} GB free)`;
  const relieved = note.relieved ? ` Autark closed ${note.relieved}.` : '';
  const close = note.apps?.length ? ` Closing ${note.apps.slice(0, 2).map(appText).join(' or ')} would help.` : '';
  return `Waiting ${minutes} min for free memory – the PC where it works is full${free}.${relieved} It starts by itself.${close}`;
}
