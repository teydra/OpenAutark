// 6.1.18: a job that only a person brings on: the plan of its machine is signed out or switched off. After ten minutes whoever
// waits for the job hears so, once each time. Mostly the machine's loop waits for the plan too and says it on the way (wait).
// But on a plan that is only switched off a job may still run for hours, and the loop is with that one: so the jobs behind it
// have a timer of their own (watch). Once a told job no longer waits for that person, what was told is taken back.
// Owns: when it is told and taken back, and of which jobs. Never: says it of a job that runs on a switched-off plan, for that one goes on to its
// end; writes a job's row, sends or looks (cloud/jobs.ts).

import { standsSince, type CloudJob, type CloudMachine } from '../../shared/model/cloud-machine.ts';
import type { Logger } from '../contracts.ts';
import type { CloudLine } from './line.ts';
import type { CloudClock, CloudMachines } from './machines.ts';

/** Signed out or switched off for this long, only a person brings the machine back: whoever waits for a job there hears of it. */
export const HELD_MS = 10 * 60_000;
/** A wait for somebody, not for a time. */
export const NEVER = 24 * 60 * 60_000;

export interface StandstillDeps {
  machines: Pick<CloudMachines, 'get' | 'list'>;
  line: Pick<CloudLine, 'waitsFor'>;
  open(): CloudJob[];
  /** Tells whoever waits for the job, and marks its row with `since`: the next time the plan stops, it is told again. */
  tell(job: CloudJob, machine: CloudMachine, since: number): void;
  /** A told job waits for no person any more: takes back what nobody has read yet, and the mark. */
  goesOn(job: CloudJob): void;
  clock: CloudClock;
  log: Pick<Logger, 'warn'>;
}

export class Standstill {
  private readonly deps: StandstillDeps;
  /** The machines with a timer, and what ends it. */
  private readonly timers = new Map<string, AbortController>();
  constructor(deps: StandstillDeps) { this.deps = deps; }

  /** How long a loop waits for a machine that only somebody else brings back; once the time is up, its jobs are told. */
  wait(machine: CloudMachine): number {
    const left = this.left(machine);
    if (left === undefined || left > 0) return left ?? NEVER;
    this.tellAll(machine);
    return NEVER;
  }

  /** Whether a job stands still and whoever waits for it was told. */
  holds(job: CloudJob): boolean {
    const machine = job.held === undefined ? undefined : this.deps.machines.get(job.machine);
    return machine !== undefined && job.held === standsSince(machine) && this.deps.line.waitsFor(job, machine.id);
  }

  /** The line or a machine changed: a told job that goes on is no longer said to stand still, and jobs that wait behind one at
   *  work on a switched-off plan are told in time. */
  watch(): void {
    for (const job of this.deps.open()) if (job.held !== undefined && !job.stopping && !this.holds(job)) this.deps.goesOn(job);
    for (const machine of this.deps.machines.list()) {
      const left = this.left(machine);
      if (left === undefined || machine.state === 'signed_out' || this.timers.has(machine.id) || !this.works(machine.id) || !this.waiting(machine).length) continue;
      const timer = new AbortController();
      this.timers.set(machine.id, timer);
      void this.later(machine.id, Math.max(0, left), timer.signal);
    }
  }

  end(): void { for (const timer of this.timers.values()) timer.abort(); this.timers.clear(); }

  private async later(id: string, ms: number, signal: AbortSignal): Promise<void> {
    try { await this.deps.clock.sleep(ms, signal); } catch { return; }
    if (signal.aborted) return;
    this.timers.delete(id);
    const machine = this.deps.machines.get(id); const left = machine && this.left(machine);
    if (machine && left !== undefined && left <= 0) this.tellAll(machine); else this.watch(); // switched on and off again meanwhile: its time began anew
  }

  /** Until whoever waits is told; undefined while no person is needed. */
  private left(machine: CloudMachine): number | undefined {
    const since = standsSince(machine);
    return since === undefined ? undefined : since + HELD_MS - this.deps.clock.now();
  }
  private works(machine: string): boolean { return this.deps.open().some((job) => job.machine === machine && job.state !== 'queued'); }

  /** The jobs that stand still with this machine and are not told yet: none that another one can take. */
  private waiting(machine: CloudMachine): CloudJob[] {
    const since = standsSince(machine);
    return this.deps.open().filter((job) => this.deps.line.waitsFor(job, machine.id) && !job.stopping && job.held !== since && (machine.state === 'signed_out' || job.state !== 'running'));
  }

  private tellAll(machine: CloudMachine): void {
    const since = standsSince(machine); if (since === undefined) return;
    for (const job of this.waiting(machine)) {
      try { this.deps.tell(job, machine, since); } catch (error) { this.deps.log.warn('cloud job wait not told', { error: String(error) }); }
    }
  }
}
