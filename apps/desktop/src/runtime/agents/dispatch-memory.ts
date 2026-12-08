// One admission queue for the dispatcher's main and split turns, before routing and engine startup.
// Under memory pressure, never stop running work and never stall the whole runtime: if no turn
// holds admission, start one. A parent holding agents.split(wait: true) can start an awaited
// part even under pressure, one split at a time (split turns cannot themselves wait this way).
// Owns: deciding when the next dispatched turn may start based on available RAM.
// Never: selects engines, caps engine memory or stops a running turn.
import { execFileSync } from '../../host/child-process.ts';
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

export interface MemoryDeps {
  free: () => number;
  now: () => number;
  headroom: number;
  enabled: () => boolean;
  waitingForSplit: (splitId: string) => boolean;
  schedule: (check: () => void) => () => void;
}

export function systemTurnMemory(enabled: MemoryDeps['enabled'], waitingForSplit: MemoryDeps['waitingForSplit']): MemoryDeps {
  return {
    free: availableMemory,
    now: () => performance.now(),
    headroom: startHeadroom(totalmem()),
    enabled,
    waitingForSplit,
    schedule: (check) => {
      const timer = setTimeout(check, RECHECK_MS);
      timer.unref?.();
      return () => clearTimeout(timer);
    },
  };
}

interface Admission {
  runId: string;
  split?: { splitId: string; parentRunId: string };
  signal: AbortSignal;
}

type Release = () => void;
interface WaitNote { freeMiB: number; reservedMiB: number; targetMiB: number }
interface Waiter {
  turn: Admission;
  cancel: () => void;
  resolve: (release?: Release) => void;
}

export class TurnMemoryGate {
  private readonly queue = new Set<Waiter>();
  private readonly active = new Map<string, { startedAt: number; split: boolean }>();
  private stopCheck?: () => void;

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
    const waiter = { turn, resolve, cancel };
    this.queue.add(waiter);
    turn.signal.addEventListener('abort', cancel, { once: true });
    const note = this.drain();
    if (note && this.queue.has(waiter)) report(note);
    return promise;
  }

  private drain(): WaitNote | undefined {
    this.stopCheck?.();
    this.stopCheck = undefined;
    if (!this.queue.size) return;
    const enabled = this.deps.enabled();
    const now = this.deps.now();
    const free = enabled ? this.deps.free() : 0;
    let reserved = 0;
    let splitActive = false;
    for (const active of this.active.values()) {
      if (now - active.startedAt < START_WINDOW_MS) reserved += START_COST;
      splitActive ||= active.split;
    }
    while (this.queue.size) {
      let next = this.queue.values().next().value;
      if (enabled && this.active.size && free - reserved < this.deps.headroom) {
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
    if (!this.queue.size) return;
    this.stopCheck = this.deps.schedule(() => this.drain());
    return { freeMiB: Math.round(free / MIB), reservedMiB: reserved / MIB, targetMiB: Math.round(this.deps.headroom / MIB) };
  }
}
