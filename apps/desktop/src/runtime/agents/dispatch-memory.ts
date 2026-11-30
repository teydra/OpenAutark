// Admission for main turns and splits.
// Einfach-Runde 2 point 4 (30.11.2026): the gate waits only while waiting can help – while one of Autark's own turns is
// starting (its start window) or one of its own heavy processes (an engine CLI, supervisor leases) runs and may end. It
// wakes when such a process ends or the start window closes – an event and one timer, no 1 s poll. Low memory with nothing
// of its own running (198 of 246 waits in the logs: memory other programs hold) starts the turn at once. 30 s stays the bound.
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
  /** How many of Autark's own heavy processes run now (engine CLIs): only their end can give memory back. */
  ownHeavy: () => number;
  /** Resolves after `ms`, when one of Autark's own processes ends, or when `signal` aborts – whichever comes first. */
  until: (ms: number, signal: AbortSignal) => Promise<void>;
}

interface WaitNote {
  freeMiB: number;
  reservedMiB: number;
  targetMiB: number;
  waitedMs: number;
  ownHeavy: number;
}

/** The gate's waiting on the real supervisor: its heavy leases and their end event. */
export function supervisorMemory(supervisor: Pick<Supervisor, 'leases' | 'onEnd'>): MemoryDeps {
  return {
    free: availableMemory,
    now: () => performance.now(),
    ownHeavy: () => supervisor.leases().filter((lease) => lease.kind === 'heavy').length,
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
      const ownHeavy = this.deps.ownHeavy();
      // Enough room – or nothing of Autark's own is starting or running, so waiting cannot give memory back.
      if (free - reserved >= START_HEADROOM || (!reserved && !ownHeavy)) {
        this.starts.push(now + START_WINDOW_MS);
        return;
      }
      const note = { freeMiB: Math.round(free / MIB), reservedMiB: reserved / MIB, targetMiB: START_HEADROOM / MIB, waitedMs: Math.round(waitedMs), ownHeavy };
      if (waitedMs >= MAX_MEMORY_WAIT_MS) {
        report('timeout', note);
        this.starts.push(now + START_WINDOW_MS);
        return;
      }
      if (!reported) {
        reported = true;
        report('waiting', note);
      }
      // Until the oldest start window closes (a starting turn's CLI shows in the reading then) or an own process ends.
      const windowLeft = reserved ? Math.min(...this.starts) - now : Infinity;
      await this.deps.until(Math.max(0, Math.min(windowLeft, MAX_MEMORY_WAIT_MS - waitedMs)), signal);
    }
  }
}
