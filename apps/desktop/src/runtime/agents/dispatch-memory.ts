// Admission for main turns and splits.
// Einfach-Runde 2 point 4 (30.11.2026; owner: "nothing waits for no reason"): with too little memory a turn waits only while
// one of Autark's own heavy processes is starting – a turn this gate just let through (its start window) or an engine CLI
// the supervisor spawned in the last START_WINDOW_MS – and only until that one has started (its window's end, one timer;
// an own process that ends wakes it too), never in a 1 s poll and never for a process that already runs. Low memory with
// nothing of its own starting (198 of 246 waits in the logs: memory other programs hold) starts the turn at once. 30 s
// stays the bound.
// Owns: deciding when a new dispatched turn may start based on RAM headroom.
// Never: changes which engine is selected or the lifetime of a running turn; polls.
import { execFileSync } from 'node:child_process';
import { freemem } from 'node:os';
import type { Supervisor } from '../system/supervisor.ts';

const MIB = 1024 ** 2;
// On 0.3.19: a cold Claude CLI was observed at ~290 MiB. Leave room for it
// and ~730 MiB for the OS, shell work and small memory fluctuations.
export const START_HEADROOM = 1024 * MIB;
const START_COST = 300 * MIB;
const START_WINDOW_MS = 5000;
export const MAX_MEMORY_WAIT_MS = 30_000;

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
  /** How long until the youngest of Autark's own heavy processes (an engine CLI) has started, in ms; 0: none is starting. */
  starting: () => number;
  /** Resolves after `ms`, when one of Autark's own processes ends, or when `signal` aborts – whichever comes first. */
  until: (ms: number, signal: AbortSignal) => Promise<void>;
}

interface WaitNote {
  freeMiB: number;
  reservedMiB: number;
  targetMiB: number;
  waitedMs: number;
  startingMs: number;
}

/** The gate's waiting on the real supervisor: its heavy leases in their first START_WINDOW_MS, and their end event. */
export function supervisorMemory(supervisor: Pick<Supervisor, 'leases' | 'onEnd'>): MemoryDeps {
  return {
    free: availableMemory,
    now: () => performance.now(),
    starting: () => {
      const now = Date.now(); // the supervisor's clock (LeaseInfo.startedAt)
      let left = 0;
      for (const lease of supervisor.leases()) if (lease.kind === 'heavy') left = Math.max(left, lease.startedAt + START_WINDOW_MS - now);
      return left;
    },
    until: (ms, signal) => new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); off(); signal.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, ms);
      timer.unref?.();
      const off = supervisor.onEnd(done);
      signal.addEventListener('abort', done, { once: true });
    }),
  };
}

/** A small start-window debit stops a burst from all spending the same free-memory sample. */
export class TurnMemoryGate {
  private starts: number[] = [];
  private readonly deps: MemoryDeps;
  constructor(deps: MemoryDeps) {
    this.deps = deps;
  }

  async wait(signal: AbortSignal, report: (phase: 'waiting' | 'timeout', note: WaitNote) => void): Promise<void> {
    const began = this.deps.now();
    let reported = false;
    while (!signal.aborted) {
      const now = this.deps.now();
      this.starts = this.starts.filter((until) => until > now);
      const reserved = this.starts.length * START_COST;
      const free = this.deps.free();
      const waitedMs = now - began;
      const windowLeft = reserved ? Math.min(...this.starts) - now : 0; // a turn this gate let through is still starting
      const startingMs = Math.max(0, this.deps.starting());
      // Enough room – or nothing of Autark's own is starting: waiting would win nothing.
      if (free - reserved >= START_HEADROOM || (!windowLeft && !startingMs)) {
        this.starts.push(now + START_WINDOW_MS);
        return;
      }
      const note = { freeMiB: Math.round(free / MIB), reservedMiB: reserved / MIB, targetMiB: START_HEADROOM / MIB, waitedMs: Math.round(waitedMs), startingMs: Math.round(startingMs) };
      if (waitedMs >= MAX_MEMORY_WAIT_MS) {
        report('timeout', note);
        this.starts.push(now + START_WINDOW_MS);
        return;
      }
      if (!reported) {
        reported = true;
        report('waiting', note);
      }
      // Until the first starting one has started (its window ends) – the reading then shows what it took – or one ends.
      const next = Math.min(...[windowLeft, startingMs].filter((ms) => ms > 0));
      await this.deps.until(Math.max(0, Math.min(next, MAX_MEMORY_WAIT_MS - waitedMs)), signal);
    }
  }
}
