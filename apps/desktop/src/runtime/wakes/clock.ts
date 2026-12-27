// The ONE timer of the runtime: armed for the earliest of the next due wake, the next moment of a source (the task times,
// tasks/due.ts) and the next job of the runtime's own (`every`, nothing stored), re-armed on every change, on power resume
// and after clock jumps – no polling loop. Due wakes are announced to the dispatcher through onDueWakes(), wakes due now
// at once (microtask batch). Each arm reports the earliest due time to `nextDue` (next-due.json, settled at stop).
// Owns: that timer. Never: stores anything or runs agents.

import { realTimers, type Timers } from '../flow/timers.ts';
import type { RuntimeServices, Scheduler } from '../contracts.ts';
import type { NextDueSink } from './next-due.ts';

export const MAX_TIMER_MS = 2 ** 31 - 1; // setTimeout overflows above this (~24.8 days)

/** Something with times of its own: when the next is due after `now`, and doing what is due. */
export interface ClockSource {
  next(now: number): number | undefined;
  run(now: number): void;
  /** The PC woke: what came due meanwhile may have to wait a moment. */
  resumed?(now: number): void;
}

export type ClockDeps = Pick<RuntimeServices, 'clock' | 'wakes'> & Partial<Pick<RuntimeServices, 'host' | 'log'>>;

export class RuntimeClock implements Scheduler {
  private readonly s: ClockDeps;
  private readonly timers: Timers;
  private readonly nextDue: NextDueSink | undefined;
  private readonly dueListeners = new Set<(agentIds: string[]) => void>();
  private readonly offs: Array<() => void> = [];
  private readonly sources = new Set<ClockSource>();
  private readonly jobs = new Set<{ at: number; everyMs: number; run: () => Promise<unknown> }>();
  private timer: unknown;
  private expectedAt?: number;
  private wakeScanAt = 0;
  private immediate = new Set<string>();
  private flushQueued = false;
  private running = false;

  constructor(deps: ClockDeps, options: { timers?: Timers; nextDue?: NextDueSink } = {}) {
    this.s = deps;
    this.timers = options.timers ?? realTimers;
    this.nextDue = options.nextDue;
  }

  add(source: ClockSource): () => void {
    this.sources.add(source);
    this.arm();
    return () => { this.sources.delete(source); };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.wakeScanAt = this.s.clock.now();
    this.offs.push(this.s.wakes.onChange(({ agentId, dueAt }) => {
      if (dueAt !== undefined && dueAt <= this.s.clock.now()) this.announce([agentId]);
      this.arm();
    }));
    if (this.s.host) {
      this.offs.push(this.s.host.onPower((event) => {
        if (event === 'resume') for (const source of this.sources) source.resumed?.(this.s.clock.now());
        if (event === 'resume' || event === 'unlock') this.tick('power');
      }));
    }
    this.announce(this.s.wakes.dueAgents(this.wakeScanAt)); // left from before a restart
    this.tick('start');
  }

  async stop(): Promise<void> { // no timer or report after this; resolves once the last report is on disk
    this.running = false;
    if (this.timer !== undefined) this.timers.clear(this.timer);
    this.timer = undefined;
    for (const off of this.offs.splice(0)) off();
    await this.nextDue?.settle?.();
  }

  onDueWakes(listener: (agentIds: string[]) => void): () => void {
    this.dueListeners.add(listener);
    return () => this.dueListeners.delete(listener);
  }

  every(everyMs: number, at: number, run: () => Promise<unknown>): () => void {
    const job = { at, everyMs, run };
    this.jobs.add(job);
    this.arm();
    return () => { this.jobs.delete(job); this.arm(); };
  }

  /** The earliest due time or wake as the database says it now, also once the clock stopped (the work state's last word, compose/lifecycle.ts). */
  earliest(): number | undefined {
    const now = this.s.clock.now();
    if (this.wakeScanAt > now) this.wakeScanAt = now; // clock went backwards
    const moments = [this.s.wakes.nextDueAfter(this.running ? this.wakeScanAt : now)]; // stopped: no tick looks at what came due since the last scan
    for (const source of this.sources) {
      try { moments.push(source.next(now)); } catch (error) { this.s.log?.warn('clock: next time unknown', { error: String(error) }); }
    }
    const known = moments.filter((at): at is number => at !== undefined);
    return known.length ? Math.min(...known) : undefined;
  }

  arm(): void {
    if (this.timer !== undefined) this.timers.clear(this.timer);
    this.timer = undefined;
    if (!this.running) return;
    const now = this.s.clock.now();
    const due = this.earliest();
    try { this.nextDue?.report(due); } catch (error) { this.s.log?.warn('next-due report failed', { error: String(error) }); }
    // a job of the runtime's own never starts a closed app: it is not part of the next-due report
    const next = Math.min(due ?? Infinity, ...[...this.jobs].map((job) => job.at));
    if (next === Infinity) { this.expectedAt = undefined; return; }
    const delay = Math.min(Math.max(next - now, 0), MAX_TIMER_MS);
    this.expectedAt = now + delay;
    this.timer = this.timers.set(() => { this.timer = undefined; this.tick('timer'); }, delay);
  }

  /** Processes everything due now, then re-arms. Safe to call any time. */
  tick(source: 'timer' | 'power' | 'start' | 'manual' = 'manual'): void {
    if (!this.running) return;
    const now = this.s.clock.now();
    if (source === 'timer' && this.expectedAt !== undefined && Math.abs(now - this.expectedAt) > 60_000) {
      this.s.log?.info('clock jump detected', { driftMs: now - this.expectedAt });
      for (const item of this.sources) item.resumed?.(now); // the PC slept: its links come back first
    }
    for (const item of this.sources) {
      try { item.run(now); } catch (error) { this.s.log?.error('clock: due work failed', { error: String(error) }); }
    }
    if (this.wakeScanAt > now) this.wakeScanAt = now;
    const agents = this.s.wakes.dueBetween(this.wakeScanAt, now);
    this.wakeScanAt = now;
    this.announce(agents);
    this.runJobs(now);
    this.arm();
  }

  private runJobs(now: number): void {
    for (const job of this.jobs) {
      if (job.at > now) continue;
      job.at = Infinity; // not due again while it runs
      void Promise.resolve().then(job.run)
        .catch((error) => this.s.log?.warn('clock: job failed', { error: String(error) }))
        .finally(() => { job.at = this.s.clock.now() + job.everyMs; this.arm(); });
    }
  }

  private announce(agentIds: string[]): void {
    for (const id of agentIds) this.immediate.add(id);
    if (!this.immediate.size || this.flushQueued) return;
    this.flushQueued = true;
    queueMicrotask(() => {
      this.flushQueued = false;
      const batch = [...this.immediate];
      this.immediate.clear();
      if (!batch.length) return;
      for (const listener of this.dueListeners) {
        try { listener(batch); } catch (error) { this.s.log?.error('onDueWakes listener failed', { error: String(error) }); }
      }
    });
  }
}
