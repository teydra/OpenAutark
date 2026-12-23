// One admission queue for the dispatcher's main and split turns, before routing and engine startup.
// Under memory pressure, never stop running work and never stall the whole runtime: if no turn
// holds admission, start one. A parent holding agents.split(wait: true) can start an awaited
// part even under pressure, one split at a time (split turns cannot themselves wait this way).
// 08.12.2026 (Stanislaus: "das muss wirklich darum voll kämpfen, dass die Agenten weiterarbeiten können"; 07.12.2026 turns
// waited 53 agent-hours, up to 90 min each, and the app died at 18:36 with Windows' commit charge used up):
// - short memory is critical memory only (17.12.2026, no switch): Windows' commit or available RAM below its mark (short()),
//   or the system's own critical signal on Linux/macOS (system/memory-reading.ts); merely low memory holds nothing;
// - before any turn waits, Autark frees its own memory (relieve: idle engine processes, hidden browser tabs –
//   agents/memory-relief.ts), every RELIEF_MS at most (PARKED_RELIEF_MS while only the budget holds parts), then checks the queue;
// - a waiting turn starts by itself as soon as memory is back (re-check every RECHECK_MS, never a timeout that drops it);
//   past LONG_WAIT_MS its live line says so in plain words with the biggest apps, and the log's warn puts a Memory line
//   into STATUS.md, which every agent's prompt shows.
// 10.12.2026 (3.4.56: 40 turns at work, the runtime's one thread so far behind that engines timed out connecting to
// Autark's tools): the same queue also holds a further turn while Autark itself is behind ('busy': BUSY_FLOOR turns at
// work and the event loop late, system/loop-lag.ts) – never a person's turn, and none longer than BUSY_MAX_MS.
// 22.12.2026 (2.1.119, measured on a 12 GB PC with 30 engines): thirteen parts waited with 2.6 GiB of RAM and 12.9 GiB of
// commit free. So a recent start counts with what an engine takes, commit and RAM each against its own reading; beside enough
// commit little RAM holds nothing; and the budget holds a part only while memory is low as well.
// 18.12.2026 (Stanislaus: "Die App muss ihre eigenen Claude Codes oder sich selbst begrenzen … Sie frisst so viel wie sie kann"):
// each company has its own queue, and five of them knew nothing of each other. Through MemoryDeps.pc (system/pc-memory.ts)
// - critical memory counts for the whole PC: the other companies' turns at work and their recent starts hold a turn here too –
//   a company without a turn of its own for OTHERS_MAX_MS, then one company after the other starts, so none is ever stuck;
// - over the budget all companies share ('budget') and with memory low, further parts wait, the ones neither a person nor their
//   parent waits for, until one of the two is over or BUDGET_MAX_MS passed. Every other turn starts, a waiting part is in nobody's way;
// - a turn a person waits on never waits for memory, however short it is: it starts first, and relief is asked for beside it.
// 23.12.2026, on a phone only (MemoryDeps.programs, system/phone-programs.ts): Android ends an app's programs beyond 32, the
// runtime's own among the first. Once a turn's route is known and its engine is a program (program()), it waits in this same queue
// for one of the places – a person's turn too, first in line, because going over ends every turn. None waits while no such turn
// runs, nor a part its parent waits for, one at a time. A turn on an API key never asks.
// Owns: deciding when the next dispatched turn may start (this PC's memory, Autark's own lateness and budget, a phone's places for
// programs), and asking for relief.
// Never: selects engines, caps engine memory, stops a running turn or closes another program.
import { MemoryReadings } from '../system/memory-reading.ts';
import type { PcLook } from '../system/pc-memory.ts';
import { BASE_PROGRAMS, OWN_LIMIT, PROGRAMS_PER_TURN } from '../system/phone-programs.ts';
import type { Admission, MemoryDeps, MemoryShort, MemoryWaitState, Release, SystemTurnMemoryOptions, WaitNote } from './dispatch-memory-types.ts';
export type { MemoryDeps, MemoryWaitState, WaitNote };

const MIB = 1024 ** 2;
// What one more engine takes until the readings show it (measured 22.12.2026, one to eight Claude CLIs side by side): 150–165 MiB
// of commit and up to 75 MiB for a command it runs; 45–55 MiB of RAM on Windows, at most 150 MiB on Linux, program file included.
const START_COMMIT = 240 * MIB;
const START_RAM = 150 * MIB;
const START_WINDOW_MS = 5000;
/**
 * … from its engine's start, which comes this long after the admission at most (else it waits for something, an account's turn):
 * after a restart with 27 parts the engines came 12 s after it, and all the parts were let in before one of them showed (22.12.2026).
 */
const START_LATE_MS = 30_000;
const RECHECK_MS = 3000;

/** Autark is behind: this many turns at work or more, and its event loop this late … */
export const BUSY_FLOOR = 8;
export const BUSY_LAG_MS = 300;
/** … counting this much lateness still to come for each start of the last START_WINDOW_MS. */
const BUSY_START_MS = 30;
/** A turn held because Autark is busy starts after this long anyway, one per recheck. */
export const BUSY_MAX_MS = 4 * 60_000;

/**
 * The threshold: a further turn waits only while less than this is left – on Windows of the commit still available, elsewhere of
 * available RAM – after the starts of the last START_WINDOW_MS. 17.12.2026 (Stanislaus: agents waited far too long, all the
 * time): the old targets held at 15 % of RAM and 10 % of the commit limit – memory that was merely low. 1 GiB is critical:
 * running engines still grow, and when Windows' commit runs out it refuses allocations and programs die (07.12.2026, 98.9 %);
 * a 1 GiB commit floor held teydra-server at a peak of 96.7 % (08.12.2026).
 */
export const CRITICAL_BYTES = 1024 * MIB;
/**
 * The mark for RAM where the commit is known: nothing dies of little RAM there, Windows pages idle programs out. 22.12.2026, 50 min
 * measured on a 12 GB PC: with 0.5–1 GiB free the taskbar answered within 25 ms in 95 of 100 seconds, with 1–2 GiB within 14–17
 * ms. The slowest of 100 took 51–97 ms above this mark and 84–254 ms below it.
 */
export const CRITICAL_RAM_BESIDE_COMMIT = 512 * MIB;
/**
 * Memory is low, not critical, below these: from there on a part has to fit into the budget. RAM: at 1 GiB beside a known commit,
 * 72 parts of three companies on a 12 GB PC took the free RAM down to 371 MiB (22.12.2026, twelve at once each). Commit: the mark
 * and room for one heavy command – twice that day one took 2.4–3.2 GiB within seconds, with 2.8 and 3.1 GiB free.
 */
export const LOW_RAM = 2048 * MIB;
export const LOW_COMMIT = 4096 * MIB;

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
/** While a turn waits for a place on a phone, idle programs are asked to go this often. */
const PROGRAM_RELIEF_MS = 15_000;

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

interface Waiter {
  turn: Admission;
  cancel: () => void;
  resolve: (release?: Release) => void;
  report: (note: WaitNote) => void;
  at: number;
  /** LONG_WAIT_MS steps already told. */
  told: number;
  /** Already admitted, it waits for a place for its engine's program (program()). */
  program?: true;
}

interface Reading { free: number; commit?: number; pressured: boolean }

const ramMark = (reading: Reading) => (reading.commit === undefined ? CRITICAL_BYTES : CRITICAL_RAM_BESIDE_COMMIT);

export class TurnMemoryGate {
  private readonly queue = new Set<Waiter>();
  private readonly active = new Map<string, { startedAt: number; engineAt?: number; engineLater: boolean; split: boolean; person: boolean; turn: Admission; /** It has a place for its engine's program. */ program?: true }>();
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
    return this.enqueue(turn, report);
  }

  /**
   * An admitted turn whose engine is a program of its own: resolves once there is a place for it (at once on a PC, and for a
   * turn that has one), or when the turn is stopped. The place is given back with the admission.
   */
  async program(runId: string, report: (note: WaitNote) => void): Promise<void> {
    const active = this.active.get(runId);
    if (!this.deps.programs || !active || active.program || active.turn.signal.aborted) return;
    await this.enqueue(active.turn, report, true);
  }

  private enqueue(turn: Admission, report: (note: WaitNote) => void, program = false): Promise<Release | undefined> {
    const { promise, resolve } = Promise.withResolvers<Release | undefined>();
    const cancel = () => {
      this.queue.delete(waiter);
      resolve(undefined);
      this.drain();
    };
    const waiter: Waiter = { turn, resolve, cancel, report, at: this.deps.now(), told: 0, ...(program ? { program: true as const } : {}) };
    if (!this.queue.size && (this.reliefAt === undefined || waiter.at - this.reliefAt >= RELIEF_MS || waiter.at < this.reliefAt)) this.relieved = undefined;
    this.queue.add(waiter);
    turn.signal.addEventListener('abort', cancel, { once: true });
    const note = this.drain();
    if (note && this.queue.has(waiter)) report(this.noteOf(waiter, note));
    return promise;
  }

  /** This turn's engine starts now (again after a switch to another one). */
  engineStarts(runId: string): void {
    const turn = this.active.get(runId);
    if (turn) turn.engineAt = this.deps.now();
  }

  /** The waits now; undefined while no turn waits. */
  state(): MemoryWaitState | undefined {
    if (!this.queue.size) return undefined;
    const now = this.deps.now();
    const oldest = Math.min(...[...this.queue].map((waiter) => waiter.at));
    const last = this.last;
    const waitedMs = Math.max(0, now - oldest);
    const apps = waitedMs >= LONG_WAIT_MS && this.lastShort !== 'budget' && this.lastShort !== 'programs' ? this.deps.apps?.() : undefined; // the process list is read only for long waits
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
   * Why memory is critical once the `recent` starts are counted, or undefined when one more fits: Windows' commit or RAM below
   * its mark (`low`: merely low), or the system's own critical signal. The one place the marks are compared – the live
   * line and STATUS.md read its answer (WaitNote.short).
   */
  private short(reading: Reading, recent: number, low = false): MemoryShort | undefined {
    if (reading.commit !== undefined && reading.commit - recent * START_COMMIT < (low ? LOW_COMMIT : CRITICAL_BYTES)) return 'commit';
    if (reading.free - recent * START_RAM < (low ? LOW_RAM : ramMark(reading))) return 'ram';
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

  /** Another turn that waits for its place is a part this one waits for: it does nothing until then. */
  private waits(runId: string): boolean {
    return [...this.queue].some((waiter) => waiter.turn.split?.parentRunId === runId && this.awaited(waiter.turn));
  }

  /** The turn's own person, or the one its awaiting parent works for. */
  private forPerson(turn: Admission): boolean {
    return turn.person === true || Boolean(turn.split && this.active.get(turn.split.parentRunId)?.person && this.awaited(turn));
  }

  /** The oldest turn a person waits on, else the oldest the budget does not hold. */
  private head(): Waiter | undefined {
    for (const waiter of this.queue) if (!waiter.program && this.forPerson(waiter.turn)) return waiter;
    for (const waiter of this.queue) if (!waiter.program && !this.parked.has(waiter)) return waiter;
    return undefined;
  }

  /** On a phone: gives the free places to the admitted turns that wait for one, a person's first; idle programs go while one still waits. */
  private givePlaces(now: number): void {
    const waiting = [...this.queue].filter((waiter) => waiter.program);
    if (!waiting.length) return;
    const counted = this.deps.programs?.() ?? 0;
    const placed = [...this.active.values()].filter((active) => active.program);
    let given = 0; // the count does not show these yet
    waiting.sort((a, b) => Number(this.forPerson(b.turn)) - Number(this.forPerson(a.turn))); // stable: the oldest first
    for (const waiter of waiting) {
      const active = this.active.get(waiter.turn.runId);
      const taken = Math.max(counted + given * PROGRAMS_PER_TURN, BASE_PROGRAMS + placed.length * PROGRAMS_PER_TURN);
      const fits = !active || !placed.length || taken + PROGRAMS_PER_TURN <= OWN_LIMIT;
      // Its parent holds a place and cannot end before it: held, neither would ever go on.
      if (!fits && (!this.awaited(waiter.turn) || placed.some((one) => one.turn.split && !this.waits(one.turn.runId)))) continue;
      this.queue.delete(waiter);
      waiter.turn.signal.removeEventListener('abort', waiter.cancel);
      if (active) { active.program = true; placed.push(active); given += 1; }
      waiter.resolve(() => undefined); // the admission's own release gives the place back
    }
    if ([...this.queue].some((waiter) => waiter.program)) this.relieve(now, PROGRAM_RELIEF_MS);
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
    if (waiter.program) return { ...note, short: 'programs' };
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
    this.givePlaces(now);
    const reading = this.read();
    const cost = reading.commit !== undefined ? START_COMMIT : START_RAM; // the budget's measurement is of the same kind (system/pc-usage.ts)
    const pc = this.deps.pc?.look();
    const others = pc?.turns ?? [];
    const newest = Math.min(...others);
    // How long each engine runs; 0 while it is still to come.
    const own = [...this.active.values()].map(({ startedAt, engineAt, engineLater }) => (engineAt === undefined && engineLater && now - startedAt < START_LATE_MS ? 0 : now - (engineAt ?? startedAt)));
    let recent = [...own, ...others].filter((age) => age < START_WINDOW_MS).length;
    let starts = own.filter((age) => age < START_WINDOW_MS).length;
    let splitActive = [...this.active.values()].some((active) => active.split);
    let room = this.room(pc?.use, [...own, ...others], cost);
    if (this.short(reading, recent)) this.relieve(now);
    while (this.queue.size) {
      let next = this.head();
      if (!next) break;
      const waited = now - next.at;
      const atWork = this.active.size > 0 || (others.length > 0 && (waited < OTHERS_MAX_MS || (newest < OTHERS_MAX_MS && waited < LONG_WAIT_MS)));
      const person = this.forPerson(next.turn);
      let held = Boolean(!person && atWork && this.short(reading, recent));
      let overdue = false;
      if (!held && !person && this.busy(starts)) {
        // Waited long enough: it starts anyway, one per recheck so they do not all arrive at once.
        overdue = now - next.at >= BUSY_MAX_MS && (this.overdueAt === undefined || now - this.overdueAt >= RECHECK_MS);
        held = !overdue;
      }
      if (held) {
        // Skip unrelated waiters only for a dependency of a live parent. A held part must
        // never be the reason its parent cannot finish and give somebody else a turn.
        next = splitActive ? undefined : [...this.queue].find((waiter) => !waiter.program && this.awaited(waiter.turn));
        if (!next) break;
      } else if (atWork && room < cost && this.short(reading, recent, true) && this.budgetHolds(next, now)) {
        this.parked.add(next);
        continue;
      }
      const { turn, cancel, resolve } = next;
      this.queue.delete(next);
      turn.signal.removeEventListener('abort', cancel);
      this.active.set(turn.runId, { startedAt: now, engineLater: turn.engineLater === true, split: Boolean(turn.split), person: this.forPerson(turn), turn });
      if (overdue) this.overdueAt = now;
      recent += 1;
      room -= cost;
      starts += 1;
      splitActive ||= Boolean(turn.split);
      resolve(() => { if (this.active.delete(turn.runId)) this.drain(); });
    }
    if (!this.queue.size) { this.longTold = false; this.lastShort = undefined; return; }
    if (this.parked.size) this.relieve(now, wasParked ? PARKED_RELIEF_MS : RELIEF_MS); // over the budget: idle engines and hidden pages go before a part waits long
    this.stopCheck = this.deps.schedule(() => this.drain());
    const turns = [...this.queue].filter((waiter) => !waiter.program).length;
    this.lastShort = !turns ? 'programs' : this.parked.size === turns ? 'budget' : this.short(reading, recent) ?? (this.busy(starts) ? 'busy' : undefined);
    const ram = this.lastShort === 'ram';
    const note: WaitNote = {
      freeMiB: Math.round(reading.free / MIB), reservedMiB: (recent * (ram ? START_RAM : cost)) / MIB, targetMiB: (ram ? ramMark(reading) : CRITICAL_BYTES) / MIB,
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
      const apps = own.short === 'budget' || own.short === 'programs' ? undefined : this.deps.apps?.(); // closing another program gives Autark no more budget
      const long: WaitNote = { ...own, waitedMs: now - waiter.at, ...(this.relieved ? { relieved: this.relieved } : {}), ...(apps?.length ? { apps } : {}) };
      try { waiter.report(long); } catch { /* the turn's line only */ }
    }
    if (first) { try { this.deps.longWait?.(); } catch { /* best effort */ } }
  }
}
