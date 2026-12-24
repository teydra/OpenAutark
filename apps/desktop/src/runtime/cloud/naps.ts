// The pauses of the loops that look after the cloud machines (cloud/jobs.ts, cloud/calls.ts): one at a time per machine, and each can be cut.
// A pause given as a function is a plan: when the line of jobs changes it is asked again, and what has passed counts. So a job
// that comes in during a long pause brings the next look forward, without a look for every job that comes.
// Owns: the running pauses. Never: how long one is (cloud/line.ts lookIn), or a look.

import type { CloudClock } from './machines.ts';

interface Nap { readonly cut: AbortController; readonly planned: boolean; again: boolean }

export class Naps {
  private readonly clock: CloudClock;
  private readonly naps = new Map<string, Nap>();
  constructor(clock: CloudClock) { this.clock = clock; }

  async nap(machine: string, ms: number | (() => number)): Promise<void> {
    const from = this.clock.now();
    for (let again = true; again;) {
      const nap: Nap = { cut: new AbortController(), planned: typeof ms === 'function', again: false };
      this.naps.set(machine, nap);
      const left = (typeof ms === 'function' ? ms() : ms) - (this.clock.now() - from);
      try { await this.clock.sleep(Math.max(0, left), nap.cut.signal); } catch { /* cut */ } finally { this.naps.delete(machine); }
      again = nap.again;
    }
  }

  /** Something happened to this machine or its job: its loop goes on now, also when the line changed in the same moment. */
  poke(machine: string): void {
    const nap = this.naps.get(machine);
    if (nap) { nap.again = false; nap.cut.abort(); }
  }

  /** The line changed: every planned pause is worked out anew. */
  replan(): void {
    for (const nap of this.naps.values()) if (nap.planned && !nap.cut.signal.aborted) { nap.again = true; nap.cut.abort(); }
  }

  end(): void { for (const machine of this.naps.keys()) this.poke(machine); }
}
