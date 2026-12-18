// One admission queue for the dispatcher's main and split turns, before routing and engine startup.
// Under memory pressure, never stop running work and never stall the whole runtime: if no turn
// holds admission, start one. A parent holding agents.split(wait: true) can start an awaited
// part even under pressure, one split at a time (split turns cannot themselves wait this way).
// 08.12.2026 (Stanislaus: "das muss wirklich darum voll kämpfen, dass die Agenten weiterarbeiten können"; 07.12.2026 turns
// waited 53 agent-hours, up to 90 min each, and the app died at 18:36 with Windows' commit charge used up):
// - short memory is critical memory only (17.12.2026, no switch): available RAM or Windows' commit still available below
//   CRITICAL_BYTES, or the system's own critical signal on Linux/macOS (system/memory-reading.ts); merely low memory holds nothing;
// - before any turn waits, Autark frees its own memory (relieve: idle engine processes, hidden browser tabs –
//   agents/memory-relief.ts), every RELIEF_MS at most (PARKED_RELIEF_MS while only the budget holds parts), then checks the queue;
// - a waiting turn starts by itself as soon as memory is back (re-check every RECHECK_MS, never a timeout that drops it);
//   past LONG_WAIT_MS its live line says so in plain words with the biggest apps, and the log's warn puts a Memory line
//   into STATUS.md, which every agent's prompt shows.
// 10.12.2026 (3.4.56: 40 turns at work, the runtime's one thread so far behind that engines timed out connecting to
// Autark's tools): the same queue also holds a further turn while Autark itself is behind ('busy': BUSY_FLOOR turns at
// work and the event loop late, system/loop-lag.ts) – never a person's turn, and none longer than BUSY_MAX_MS.
// 18.12.2026 (Stanislaus: "Die App muss ihre eigenen Claude Codes oder sich selbst begrenzen … Sie frisst so viel wie sie kann"):
// each company has its own queue, and five of them knew nothing of each other. Through MemoryDeps.pc (system/pc-memory.ts)
// - critical memory counts for the whole PC: the other companies' turns at work and their recent starts hold a turn here too –
//   a company without a turn of its own for OTHERS_MAX_MS, then one company after the other starts, so none is ever stuck;
// - over the budget all companies share ('budget') further parts wait, the ones neither a person nor their parent waits for,
//   until there is room or BUDGET_MAX_MS passed. Every other turn starts as before, and a waiting part is in nobody's way;
// - a turn a person waits on never waits for memory, however short it is: it starts first, and relief is asked for beside it.
// Owns: deciding when the next dispatched turn may start (this PC's memory, Autark's own lateness and budget), and asking for relief.
// Never: selects engines, caps engine memory, stops a running turn or closes another program.
import { MemoryReadings, appText, type HeavyApp } from '../system/memory-reading.ts';
import type { PcLook, PcTurns } from '../system/pc-memory.ts';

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

/**
 * The one threshold: a further turn waits only while less than this is left – of available RAM, and on Windows of the commit
 * still available – after the starts of the last START_WINDOW_MS. 17.12.2026 (Stanislaus: agents waited far too long, all the
 * time): the old targets held at 15 % of RAM (4.8 GB on a 32 GB PC) and 10 % of the commit limit – memory that was merely low.
 * 1 GiB is critical: a cold engine takes 300–420 MiB, running ones still grow, and when Windows' commit runs out it refuses
 * allocations and programs die (07.12.2026, 98.9 %); a 1 GiB commit floor held teydra-server at a peak of 96.7 % (08.12.2026).
 */
export const CRITICAL_BYTES = 1024 * MIB;

/** While memory is critical Autark frees its own (agents/memory-relief.ts) at most this often. */
export const RELIEF_MS = 60_000;
/** Parts parked by the budget ask for it when the parking begins, then this often: what one relief left is in use or comes back soon. */
export const PARKED_RELIEF_MS = 5 * 60_000;
/** A turn waiting this long says so in its live line, again every such step, and the first one of a wait tells the log (STATUS.md Memory). */
export const LONG_WAIT_MS = 5 * 60_000;
/**
 * While memory is critical, other companies' turns hold one of a company that has none at work this long, and their newest start
 * this long again (so the held companies do not all start at once) – LONG_WAIT_MS in all at most.
 */
export const OTHERS_MAX_MS = 60_000;
/** A part held by the budget starts after this long anyway, one per RELIEF_MS: the budget slows work down, it never stops it. */
export const BUDGET_MAX_MS = 10 * 60_000;

export interface MemoryDeps {
  free: () => number;
  now: () => number;
  waitingForSplit: (splitId: string) => boolean;
  schedule: (check: () => void) => () => void;
  /** Windows: commit still available in bytes (cached reading); undefined elsewhere or unknown. */
  commit?: () => number | undefined;
  /** Windows: the share of the commit limit in use, 0..1 (the status line). */
  commitUsed?: () => number | undefined;
  /** Linux/macOS: the system already reclaims hard (PSI, macOS critical level). */
  pressured?: () => boolean;
  /** How late the runtime's event loop is in milliseconds (system/loop-lag.ts); undefined while unknown. */
  lag?: () => number | undefined;
  /**
   * Autark frees its own memory (idle engine processes, hidden browser tabs) – before any turn waits (relieve() says how often).
   * Resolves with what it freed in words ("2 idle engine processes"), or undefined when nothing went.
   */
  relieve?: () => Promise<string | undefined | void>;
  /** A wait passed LONG_WAIT_MS for the first time since the queue was last empty – a bare trigger (the state is in state()). */
  longWait?: () => void;
  /** The heaviest other programs (cached; may be undefined until read). */
  apps?: () => HeavyApp[] | undefined;
  /** This PC's other companies and the budget they share; without it this gate is alone. */
  pc?: PcTurns;
}

export interface SystemTurnMemoryOptions {
  /** All readings come from here (system/memory-reading.ts); without it one of its own (no Windows commit without main's reading). */
  readings?: MemoryReadings;
  relieve?: MemoryDeps['relieve'];
  longWait?: MemoryDeps['longWait'];
  apps?: MemoryDeps['apps'];
  lag?: MemoryDeps['lag'];
  pc?: PcTurns;
}

export function systemTurnMemory(waitingForSplit: MemoryDeps['waitingForSplit'], options: SystemTurnMemoryOptions = {}): MemoryDeps {
  const { readings = new MemoryReadings({ platform: process.platform, now: () => performance.now() }), ...rest } = options;
  return {
    free: () => readings.available(),
    commit: () => readings.commit(),
    commitUsed: () => readings.commitUsed(),
    pressured: () => readings.pressured(),
    now: () => performance.now(),
    waitingForSplit,
    schedule: (check) => {
      const timer = setTimeout(check, RECHECK_MS);
      timer.unref?.();
      return () => clearTimeout(timer);
    },
    ...rest,
  };
}

/** Why a turn may not start now: available RAM, Windows' commit, the system's own pressure signal (Linux/macOS), Autark itself being behind, or its budget being used up. */
export type MemoryShort = 'ram' | 'commit' | 'pressure' | 'busy' | 'budget';

interface Admission {
  runId: string;
  split?: { splitId: string; parentRunId: string };
  /** A person waits on this turn: first in the queue, and never held – not by memory, not because Autark is busy. */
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
  /** What all of Autark holds and may hold on this PC, while the budget holds a part. */
  usedMiB?: number;
  budgetMiB?: number;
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

interface Reading { free: number; commit?: number; pressured: boolean }

export class TurnMemoryGate {
  private readonly queue = new Set<Waiter>();
  private readonly active = new Map<string, { startedAt: number; split: boolean; person: boolean }>();
  /** When a turn last started only because it had waited BUSY_MAX_MS. */
  private overdueAt?: number;
  /** The parts only the budget holds (the last check), and when one last started only because it had waited BUDGET_MAX_MS. */
  private parked = new Set<Waiter>();
  private overBudgetAt?: number;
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
    if (note && this.queue.has(waiter)) report(this.noteOf(waiter, note));
    return promise;
  }

  /** The waits now; undefined while no turn waits. */
  state(): MemoryWaitState | undefined {
    if (!this.queue.size) return undefined;
    const now = this.deps.now();
    const oldest = Math.min(...[...this.queue].map((waiter) => waiter.at));
    const last = this.last;
    const waitedMs = Math.max(0, now - oldest);
    const apps = waitedMs >= LONG_WAIT_MS && this.lastShort !== 'budget' ? this.deps.apps?.() : undefined; // the process list is read only for long waits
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
    let pressured = false;
    try { commit = this.deps.commit?.(); } catch { commit = undefined; }
    try { pressured = this.deps.pressured?.() === true; } catch { pressured = false; }
    this.last = { free: this.deps.free(), ...(commit !== undefined ? { commit } : {}), pressured };
    return this.last;
  }

  /**
   * Why one more start on top of `reserved` would make memory critical, or undefined when it fits: RAM or Windows commit below
   * CRITICAL_BYTES, or the system's own critical signal. The one place the threshold is compared – the live line and STATUS.md
   * read its answer (WaitNote.short).
   */
  private short(reading: Reading, reserved: number): MemoryShort | undefined {
    if (reading.commit !== undefined && reading.commit - reserved < CRITICAL_BYTES) return 'commit';
    if (reading.free - reserved < CRITICAL_BYTES) return 'ram';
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

  /** A part whose parent is at work and waits for it. */
  private awaited({ split }: Admission): boolean {
    return Boolean(split && this.active.has(split.parentRunId) && this.deps.waitingForSplit(split.splitId));
  }

  /** The turn's own person, or the one its awaiting parent works for. */
  private forPerson(turn: Admission): boolean {
    return turn.person === true || Boolean(turn.split && this.active.get(turn.split.parentRunId)?.person && this.awaited(turn));
  }

  /** The oldest turn a person waits on, else the oldest the budget does not hold. */
  private head(): Waiter | undefined {
    for (const waiter of this.queue) if (this.forPerson(waiter.turn)) return waiter;
    for (const waiter of this.queue) if (!this.parked.has(waiter)) return waiter;
    return undefined;
  }

  /** What Autark may still take of its budget after the starts the last measurement does not show (turns at work, by age). */
  private room(use: PcLook['use'], ages: readonly number[], cost: number): number {
    if (!use) return Infinity;
    return use.budget - use.bytes - cost * ages.filter((age) => age <= use.ageMs + START_WINDOW_MS).length;
  }

  /** The budget holds this one: a part nobody waits for, not yet BUDGET_MAX_MS – past it one per RELIEF_MS starts anyway. */
  private budgetHolds({ turn, at }: Waiter, now: number): boolean {
    if (!turn.split || this.forPerson(turn) || this.awaited(turn)) return false;
    if (now - at < BUDGET_MAX_MS || (this.overBudgetAt !== undefined && now - this.overBudgetAt < RELIEF_MS)) return true;
    this.overBudgetAt = now;
    return false;
  }

  /** The note as this waiter hears it: a part the budget holds is not told the reason another turn waits for. */
  private noteOf(waiter: Waiter, note: WaitNote): WaitNote {
    return this.parked.has(waiter) ? { ...note, short: 'budget' } : note;
  }

  /** Autark frees its own memory first, at most `every` so often; the queue is checked again as soon as it is done. */
  private relieve(now: number, every = RELIEF_MS): void {
    if (!this.deps.relieve || (this.reliefAt !== undefined && now - this.reliefAt < every && now >= this.reliefAt)) return;
    this.reliefAt = now;
    this.deps.pc?.askRelief();
    let done: Promise<string | undefined | void>;
    try { done = this.deps.relieve(); } catch { return; }
    void done.then((freed) => {
      if (typeof freed === 'string' && freed) this.relieved = freed;
      if (this.queue.size) this.drain();
    }, () => undefined);
  }

  /** Starts what may start and tells the PC's other companies which turns are at work here. */
  private drain(): WaitNote | undefined {
    const note = this.admit();
    const now = this.deps.now();
    this.deps.pc?.tell(new Map([...this.active].map(([runId, { startedAt }]) => [runId, Math.max(0, now - startedAt)])));
    return note;
  }

  private admit(): WaitNote | undefined {
    this.stopCheck?.();
    this.stopCheck = undefined;
    const wasParked = this.parked.size > 0;
    this.parked = new Set();
    if (!this.queue.size) { this.longTold = false; return; }
    const now = this.deps.now();
    const reading = this.read();
    const cost = reading.commit !== undefined ? START_COST : RAM_START_COST;
    const pc = this.deps.pc?.look();
    const others = pc?.turns ?? [];
    const newest = Math.min(...others);
    const own = [...this.active.values()].map((active) => now - active.startedAt);
    let reserved = cost * [...own, ...others].filter((age) => age < START_WINDOW_MS).length;
    let starts = own.filter((age) => age < START_WINDOW_MS).length;
    let splitActive = [...this.active.values()].some((active) => active.split);
    let room = this.room(pc?.use, [...own, ...others], cost);
    if (this.short(reading, reserved)) this.relieve(now);
    while (this.queue.size) {
      let next = this.head();
      if (!next) break;
      const waited = now - next.at;
      const atWork = this.active.size > 0 || (others.length > 0 && (waited < OTHERS_MAX_MS || (newest < OTHERS_MAX_MS && waited < LONG_WAIT_MS)));
      const person = this.forPerson(next.turn);
      let held = Boolean(!person && atWork && this.short(reading, reserved));
      let overdue = false;
      if (!held && !person && this.busy(starts)) {
        // Waited long enough: it starts anyway, one per recheck so they do not all arrive at once.
        overdue = now - next.at >= BUSY_MAX_MS && (this.overdueAt === undefined || now - this.overdueAt >= RECHECK_MS);
        held = !overdue;
      }
      if (held) {
        // Skip unrelated waiters only for a dependency of a live parent. A held part must
        // never be the reason its parent cannot finish and give somebody else a turn.
        next = splitActive ? undefined : [...this.queue].find((waiter) => this.awaited(waiter.turn));
        if (!next) break;
      } else if (atWork && room < cost && this.budgetHolds(next, now)) {
        this.parked.add(next);
        continue;
      }
      const { turn, cancel, resolve } = next;
      this.queue.delete(next);
      turn.signal.removeEventListener('abort', cancel);
      this.active.set(turn.runId, { startedAt: now, split: Boolean(turn.split), person: this.forPerson(turn) });
      if (overdue) this.overdueAt = now;
      reserved += cost;
      room -= cost;
      starts += 1;
      splitActive ||= Boolean(turn.split);
      resolve(() => { if (this.active.delete(turn.runId)) this.drain(); });
    }
    if (!this.queue.size) { this.longTold = false; this.lastShort = undefined; return; }
    if (this.parked.size) this.relieve(now, wasParked ? PARKED_RELIEF_MS : RELIEF_MS); // over the budget: idle engines and hidden pages go before a part waits long
    this.stopCheck = this.deps.schedule(() => this.drain());
    this.lastShort = this.parked.size === this.queue.size ? 'budget' : this.short(reading, reserved) ?? (this.busy(starts) ? 'busy' : undefined);
    const note: WaitNote = {
      freeMiB: Math.round(reading.free / MIB), reservedMiB: reserved / MIB, targetMiB: CRITICAL_BYTES / MIB,
      ...(reading.commit !== undefined ? { commitFreeMiB: Math.round(reading.commit / MIB) } : {}),
      ...(reading.pressured ? { pressured: true as const } : {}),
      ...(this.lastShort ? { short: this.lastShort } : {}),
      ...(this.lastShort === 'busy' ? { lagMs: this.lag(), atWork: this.active.size } : {}),
      ...(pc?.use && this.parked.size ? { usedMiB: Math.round(pc.use.bytes / MIB), budgetMiB: Math.round(pc.use.budget / MIB) } : {}),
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
      const own = this.noteOf(waiter, note);
      const apps = own.short === 'budget' ? undefined : this.deps.apps?.(); // closing another program gives Autark no more budget
      const long: WaitNote = { ...own, waitedMs: now - waiter.at, ...(this.relieved ? { relieved: this.relieved } : {}), ...(apps?.length ? { apps } : {}) };
      try { waiter.report(long); } catch { /* the turn's line only */ }
    }
    if (first) { try { this.deps.longWait?.(); } catch { /* best effort */ } }
  }
}

/**
 * The gate's wait words for a turn held and not started – the status line (dispatch-runs.ts), the live card and the call voice
 * (calls/live/digest.ts) and the long-wait line below read them here (11.12.2026: three copies, one table). `line` is the
 * status text, `why` the reason as a sentence.
 */
export const QUEUE_WORDS: Record<'memory' | 'busy' | 'budget', { line: string; why: string }> = {
  memory: { line: 'Waiting for available memory', why: 'this PC is short of free memory' },
  busy: { line: 'Waiting – Autark is busy', why: 'Autark is busy with many turns on the PC where it works' },
  budget: { line: 'Waiting – Autark uses all the memory it may', why: 'Autark already uses all the memory it may on the PC where it works' },
};

/**
 * The live line of a turn that waits long – plain words for the person (07.12.2026: "Waiting on memory" for an hour said nothing).
 * "Waiting 12 min for free memory – the PC where it works is full (0.8 GB free). Autark closed 2 idle engine processes. It starts by itself.
 * Closing chrome (2.4 GB) would help." The GB are those of the limit that holds the turn (WaitNote.short); Autark's own relief is
 * named only when it freed something during this wait.
 */
export function longWaitLine(note: WaitNote): string {
  const minutes = Math.max(1, Math.round((note.waitedMs ?? 0) / 60_000));
  if (note.short === 'busy') return `Waiting ${minutes} min – ${QUEUE_WORDS.busy.why}. It starts by itself.`;
  if (note.short === 'budget') {
    const numbers = note.usedMiB !== undefined && note.budgetMiB !== undefined ? ` (${(note.usedMiB / 1024).toFixed(1)} of ${(note.budgetMiB / 1024).toFixed(1)} GB)` : '';
    return `Waiting ${minutes} min – ${QUEUE_WORDS.budget.why}${numbers}. It starts by itself.`;
  }
  const freeMiB = note.short === 'commit' && note.commitFreeMiB !== undefined ? note.commitFreeMiB : note.freeMiB;
  const free = note.short === 'pressure' ? '' : ` (${(Math.max(0, freeMiB) / 1024).toFixed(1)} GB free)`;
  const relieved = note.relieved ? ` Autark closed ${note.relieved}.` : '';
  const close = note.apps?.length ? ` Closing ${note.apps.slice(0, 2).map(appText).join(' or ')} would help.` : '';
  return `Waiting ${minutes} min for free memory – the PC where it works is full${free}.${relieved} It starts by itself.${close}`;
}
