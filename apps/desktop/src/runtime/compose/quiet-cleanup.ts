// 24.12.2026 (owner: "automatically … always a bit"): Autark takes its own working leftovers off the disk a little at a time.
// When a turn ended, at most once an hour and for SWEEP_MS in all, one step after the other; what is left waits for the next
// hour, which begins with the step after the one that used the time up: a big leftover holds up no other. While somebody is
// in a call here or a turn waits for memory it does not begin: the next turn's end asks again. No timer: an app nobody uses does nothing.
// What goes, after how long and what never does, each step says for itself, in its own file.
// Owns: when the steps run, in which order and for how long. Never: decides what a step removes.

import type { Clock, Logger, RuntimeServices } from '../contracts.ts';
import type { Run } from '../../shared/model/runs.ts';

export const EVERY_MS = 60 * 60 * 1000;
export const SWEEP_MS = 20 * 1000;

export interface CleanupStep {
  name: string;
  /** Removes what is due and answers how many things went. It begins nothing new once the clock is at `until` or `going` says no. */
  run(until: number, going?: () => boolean): number | Promise<number>;
}

export interface QuietCleanupDeps {
  clock: Clock;
  /** Elapsed milliseconds, independent of changes to the wall clock. */
  monotonic?(): number;
  bus?: RuntimeServices['bus'];
  log?: Logger;
  /** Something a person would feel is going on. */
  busy(): boolean;
  steps: readonly CleanupStep[];
}

export class QuietCleanup {
  private readonly d: QuietCleanupDeps;
  private readonly failed = new Set<string>(); // steps whose error is in the log: said once, not every hour
  private off: (() => void) | undefined;
  private last: number | undefined;
  private next = 0;
  private stopped = false;
  private work: Promise<void> = Promise.resolve();

  constructor(deps: QuietCleanupDeps) { this.d = deps; }

  start(): void { this.off ??= this.d.bus?.on('run.upserted', (run) => this.ended(run)); }

  stop(): void { this.stopped = true; this.off?.(); this.off = undefined; }

  /** The round under way, for tests. */
  settled(): Promise<void> { return this.work; }

  private ended(run: Pick<Run, 'endedAt' | 'status'>): void {
    if (this.stopped || run.endedAt === undefined || run.status === 'running' || run.status === 'queued') return;
    const now = this.d.clock.now();
    if (this.last !== undefined && now >= this.last && now - this.last < EVERY_MS) return; // a clock set back begins a new hour
    if (this.d.busy()) return;
    this.last = now;
    this.work = this.work.then(() => this.round()).catch((error) => this.d.log?.warn('quiet cleanup', { error: String(error) }));
  }

  private async round(): Promise<void> {
    const until = this.d.clock.now() + SWEEP_MS;
    const elapsed = this.d.monotonic ?? (() => performance.now());
    const cap = elapsed() + SWEEP_MS; // setting the wall clock back must not buy another second
    const going = (): boolean => !this.stopped && this.d.clock.now() < until && elapsed() < cap && !this.d.busy();
    const from = this.next;
    for (let n = 0; n < this.d.steps.length; n += 1) {
      if (!going()) return;
      const at = (from + n) % this.d.steps.length;
      const step = this.d.steps[at];
      this.next = (at + 1) % this.d.steps.length;
      try {
        const removed = await step.run(until, going);
        if (removed > 0) this.d.log?.info('quiet cleanup', { step: step.name, removed });
      } catch (error) {
        if (!this.stopped && !this.failed.has(step.name)) this.d.log?.warn('quiet cleanup: a step failed, the others go on', { step: step.name, error: String(error) });
        this.failed.add(step.name);
      }
    }
  }
}
