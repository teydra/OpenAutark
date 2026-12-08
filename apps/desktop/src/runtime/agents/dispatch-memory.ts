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
// Owns: deciding when the next dispatched turn may start based on available memory, and asking for relief.
// Never: selects engines, caps engine memory, stops a running turn or closes another program.
import { execFileSync } from 'node:child_process';
import { freemem, totalmem } from 'node:os';

const MIB = 1024 ** 2;
// A cold Claude CLI was measured around 290–350 MiB. Debit recent starts until the OS
// reading is likely to reflect them, leaving additional headroom for the OS and tools.
const START_COST = 350 * MIB;
const START_WINDOW_MS = 5000;
const RECHECK_MS = 3000;

export function startHeadroom(totalBytes: number): number {
  return Math.max(1536 * MIB, Math.ceil(totalBytes * 0.15));
}

/**
 * Memory a new turn can use now, in bytes. os.freemem() is MemAvailable on Linux and the available physical memory on Windows,
 * but on macOS it counts only never-used pages: a Mac with 8 GB and nothing running reports a few hundred MiB "free" because the
 * rest is cache and inactive pages the system hands out on demand. 26.11.2026 (Felix): with that number every turn on a Mac
 * waited the full 30 s (the 0.3.20 Mac release check timed out on its demo chat). On macOS free + inactive + speculative pages
 * from vm_stat are the memory that is available without swapping; any failure falls back to freemem().
 */
export function availableMemory(): number {
  if (process.platform !== 'darwin') return freemem();
  return cachedMac(performance.now(), () => {
    try {
      return parseVmStat(execFileSync('/usr/bin/vm_stat', { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] })) ?? freemem();
    } catch { return freemem(); }
  });
}

/** vm_stat is a subprocess: a burst of turns and the re-checks of a waiting one share one reading for a few seconds. */
const MAC_READING_MS = 3000;
let macReading: { at: number; bytes: number } | undefined;
export function cachedMac(now: number, read: () => number): number {
  if (!macReading || now - macReading.at >= MAC_READING_MS || now < macReading.at) macReading = { at: now, bytes: read() };
  return macReading.bytes;
}
export function forgetMacReading(): void { macReading = undefined; }

/** Bytes that are free, inactive or speculative in `vm_stat` output; undefined when the output is not in that format. */
export function parseVmStat(text: string): number | undefined {
  const size = /page size of (\d+) bytes/.exec(text)?.[1];
  const pages = (name: string) => Number(new RegExp(`^Pages ${name}:\\s+(\\d+)\\.`, 'm').exec(text)?.[1]);
  const total = pages('free') + pages('inactive') + pages('speculative');
  return size && Number.isFinite(total) ? total * Number(size) : undefined;
}


/**
 * Windows: below this much commit still available no further turn starts – a new engine process takes ~400 MiB of commit at
 * once, and an allocation Windows refuses kills programs although RAM looks free (system/memory-reading.ts).
 */
export function commitHeadroom(totalBytes: number): number {
  return Math.max(1024 * MIB, Math.ceil(totalBytes * 0.08));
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
  commitHeadroom?: number;
  /** Windows: the share of the commit limit in use, 0..1 (the status line). */
  commitUsed?: () => number | undefined;
  /** Linux/macOS: the system already reclaims hard (PSI, macOS critical level). */
  pressured?: () => boolean;
  /** Autark frees its own memory (idle engine processes, hidden browser tabs) – before any turn waits, at most every RELIEF_MS. */
  relieve?: () => Promise<unknown>;
  /** A wait passed LONG_WAIT_MS for the first time since the queue was last empty. */
  longWait?: (state: MemoryWaitState) => void;
  /** The heaviest other programs as text (cached; may be undefined until read). */
  apps?: () => string | undefined;
}

export interface SystemTurnMemoryOptions {
  commit?: MemoryDeps['commit'];
  commitUsed?: MemoryDeps['commitUsed'];
  pressured?: MemoryDeps['pressured'];
  relieve?: MemoryDeps['relieve'];
  longWait?: MemoryDeps['longWait'];
  apps?: MemoryDeps['apps'];
}

export function systemTurnMemory(enabled: MemoryDeps['enabled'], waitingForSplit: MemoryDeps['waitingForSplit'], options: SystemTurnMemoryOptions = {}): MemoryDeps {
  const total = totalmem();
  return {
    free: availableMemory,
    now: () => performance.now(),
    headroom: startHeadroom(total),
    commitHeadroom: commitHeadroom(total),
    enabled,
    waitingForSplit,
    schedule: (check) => {
      const timer = setTimeout(check, RECHECK_MS);
      timer.unref?.();
      return () => clearTimeout(timer);
    },
    ...options,
  };
}

interface Admission {
  runId: string;
  split?: { splitId: string; parentRunId: string };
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
  /** Set on the later reports of a long wait (LONG_WAIT_MS steps). */
  waitedMs?: number;
  /** The heaviest other programs, when known. */
  apps?: string;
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
  /** What the last relief freed (agents/memory-relief.ts), when it freed anything. */
  relieved?: string;
  apps?: string;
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
  private readonly active = new Map<string, { startedAt: number; split: boolean }>();
  private stopCheck?: () => void;
  private reliefAt?: number;
  private longTold = false;
  private last?: Reading;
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
    this.queue.add(waiter);
    turn.signal.addEventListener('abort', cancel, { once: true });
    const note = this.drain();
    if (note && this.queue.has(waiter)) report(note);
    return promise;
  }

  /** What the last relief freed, in words ("2 idle engine processes, 3 hidden tabs"); memory-relief.ts says it. */
  noteRelief(text: string | undefined): void { if (text) this.relieved = text; }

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
      ...(this.relieved ? { relieved: this.relieved } : {}),
      ...(apps ? { apps } : {}),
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

  /** Too little memory for one more start on top of `reserved`: RAM, Windows commit or the system's own pressure signal. */
  private short(reading: Reading, reserved: number): boolean {
    if (reading.free - reserved < this.deps.headroom) return true;
    if (reading.commit !== undefined && reading.commit - reserved < (this.deps.commitHeadroom ?? 0)) return true;
    return reading.pressured;
  }

  /** Autark frees its own memory first (at most every RELIEF_MS); the queue is checked again as soon as it is done. */
  private relieve(now: number): void {
    if (!this.deps.relieve || (this.reliefAt !== undefined && now - this.reliefAt < RELIEF_MS && now >= this.reliefAt)) return;
    this.reliefAt = now;
    let done: Promise<unknown>;
    try { done = this.deps.relieve(); } catch { return; }
    void done.then(() => { if (this.queue.size) this.drain(); }, () => undefined);
  }

  private drain(): WaitNote | undefined {
    this.stopCheck?.();
    this.stopCheck = undefined;
    if (!this.queue.size) { this.longTold = false; return; }
    const enabled = this.deps.enabled();
    const now = this.deps.now();
    const reading = enabled ? this.read() : undefined;
    let reserved = 0;
    let splitActive = false;
    for (const active of this.active.values()) {
      if (now - active.startedAt < START_WINDOW_MS) reserved += START_COST;
      splitActive ||= active.split;
    }
    if (reading && this.short(reading, reserved)) this.relieve(now);
    while (this.queue.size) {
      let next = this.queue.values().next().value;
      if (reading && this.active.size && this.short(reading, reserved)) {
        // Skip unrelated waiters only for a dependency of a live parent. A held part must
        // never be the reason its parent cannot finish and give somebody else a turn.
        next = splitActive ? undefined : [...this.queue].find(({ turn: { split } }) =>
          split && this.active.has(split.parentRunId) && this.deps.waitingForSplit(split.splitId));
        if (!next) break;
      }
      if (!next) break;
      const { turn, cancel, resolve } = next;
      this.queue.delete(next);
      turn.signal.removeEventListener('abort', cancel);
      this.active.set(turn.runId, { startedAt: now, split: Boolean(turn.split) });
      reserved += START_COST;
      splitActive ||= Boolean(turn.split);
      resolve(() => { if (this.active.delete(turn.runId)) this.drain(); });
    }
    if (!this.queue.size) { this.longTold = false; return; }
    this.stopCheck = this.deps.schedule(() => this.drain());
    const note: WaitNote = {
      freeMiB: Math.round((reading?.free ?? 0) / MIB), reservedMiB: reserved / MIB, targetMiB: Math.round(this.deps.headroom / MIB),
      ...(reading?.commit !== undefined ? { commitFreeMiB: Math.round(reading.commit / MIB) } : {}),
      ...(reading?.pressured ? { pressured: true as const } : {}),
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
      try { waiter.report({ ...note, waitedMs: now - waiter.at, ...(apps ? { apps } : {}) }); } catch { /* the turn's line only */ }
    }
    if (first) { const state = this.state(); if (state) { try { this.deps.longWait?.(state); } catch { /* best effort */ } } }
  }
}

/** The live line of a turn that waits long – plain words for the person (07.12.2026: "Waiting on memory" for an hour said nothing). */
export function longWaitLine(note: WaitNote): string {
  const minutes = Math.max(1, Math.round((note.waitedMs ?? 0) / 60_000));
  const commit = note.commitFreeMiB !== undefined && note.commitFreeMiB < note.targetMiB ? ', page file nearly full' : '';
  const apps = note.apps ? ` Biggest apps: ${note.apps}.` : '';
  return `Waiting for free memory for ${minutes} min – this PC is full (${(note.freeMiB / 1024).toFixed(1)} GB free${commit}); Autark closed what it could. It starts by itself.${apps}`;
}
