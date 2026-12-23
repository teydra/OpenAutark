// 6.1.12: one line of jobs for all cloud machines. A queued job belongs to no machine; the first free one that is usable takes
// the oldest. One that names an earlier job (`after`) needs that job's files, so it waits for its machine alone and goes first
// there. While no machine is usable the likeliest one holds the line, so its loop waits or fails as with a single machine; a
// machine that becomes usable takes over what was only held. The person says how many machines may run (kv cloud.line, first 1);
// when all are busy and a job still waits, one further machine is started, at most one at a time, and none beside a machine
// that is not simply ready: a used-up plan or a sign-out hits all of them, and a start that failed is the person's to repeat.
// Machines above the number end what they have. Who has a queued job is known in memory only: after a restart it waits again.
// Owns: the number, who takes the next job, and when a further machine starts. Never: starts the first machine, sends
// anything, changes a job's row (cloud/jobs.ts) or removes a machine.

import { limitUntil, MOST_MACHINES, type CloudJob, type CloudLineView, type CloudMachine, type CloudMachineView } from '../../shared/model/cloud-machine.ts';
import type { KvRepo } from '../store/kv.ts';
import type { CloudClock, CloudMachines } from './machines.ts';

export interface LineDeps {
  kv: Pick<KvRepo, 'get' | 'set'>;
  machines: Pick<CloudMachines, 'list' | 'views' | 'another' | 'startsNow'>;
  /** Whether agent work may start now: not after "Stop all". */
  mayStart?(): boolean;
  clock: CloudClock;
}

const NS = 'cloud.line';
/** How soon a machine will do a job: 0 now. */
const RANK: Record<CloudMachine['state'], number> = { ready: 0, starting: 1, limit: 2, signed_out: 3, failed: 4 };
/** Waits in the line: no machine has it, or one only holds it. */
const shared = (job: CloudJob): boolean => job.state === 'queued' && !job.after;

export class CloudLine {
  private readonly deps: LineDeps;
  /** Queued job → the machine that prepares it. */
  private readonly taken = new Map<string, string>();
  constructor(deps: LineDeps) { this.deps = deps; }

  /** How many machines may run. */
  allowed(): number { return Math.min(MOST_MACHINES, Math.max(1, Math.round(this.deps.kv.get<number>(NS, 'machines') ?? 1))); }
  allow(machines: number): void { this.deps.kv.set(NS, 'machines', machines, this.deps.clock.now()); }

  /** The machines that take new jobs, in the order they came. */
  machines(): CloudMachine[] { return this.deps.machines.list().slice(0, this.allowed()); }
  /** The machine a job without `after` most likely gets. */
  first(): CloudMachine | undefined { return this.takers()[0]; }

  /** The machines that take jobs now: every usable one, else the one that is usable soonest. */
  private takers(): CloudMachine[] {
    const line = this.machines().map((machine) => ({ machine, rank: machine.state === 'limit' && this.deps.clock.now() >= limitUntil(machine) ? 0 : RANK[machine.state] }));
    const best = Math.min(...line.map(({ rank }) => rank));
    return line.filter(({ rank }) => rank === best).slice(0, best ? 1 : undefined).map(({ machine }) => machine);
  }
  private takes(machine: string): boolean { return this.takers().some(({ id }) => id === machine); }

  /** What this machine does next: what it was handed, what needs its files, then the oldest of the line, which is its from here on. */
  next(machine: string, open: readonly CloudJob[]): CloudJob | undefined {
    const own = open.find((job) => job.machine === machine && job.state !== 'queued') ?? open.find((job) => job.machine === machine && job.after);
    if (own || !this.takes(machine)) return own;
    const job = open.find((one) => shared(one) && (this.holder(one) ?? machine) === machine);
    if (job) this.taken.set(job.id, machine);
    return job;
  }

  /** The machine that prepares a job of the line. One that takes none any more has lost it. */
  private holder(job: CloudJob): string | undefined { const machine = this.taken.get(job.id); return machine !== undefined && this.takes(machine) ? machine : undefined; }

  /** Whether a queued job is still this machine's: a usable one may have taken it, or the person lowered the number. */
  holds(job: CloudJob, machine: string): boolean { return shared(job) ? this.holder(job) === machine : job.machine === machine; }
  /** Whether a job waits for this machine and for no other. */
  waitsFor(job: CloudJob, machine: string): boolean { return shared(job) ? this.takes(machine) : job.machine === machine; }
  /** Whether a job ends with this machine: one in the line only when no machine is left. */
  endsWith(job: CloudJob, machine: string): boolean { return shared(job) ? !this.machines().length : job.machine === machine; }

  /** The machine a job is on; undefined while it waits for whichever is free first. With one machine in the line that is always this one. */
  private place(job: CloudJob, line: readonly CloudMachine[]): string | undefined {
    return shared(job) ? line.length === 1 ? line[0].id : this.holder(job) : job.machine;
  }
  /** What stands before a new job in the line: nothing when a machine is free, else how many jobs no machine has yet. */
  before(open: readonly CloudJob[]): { free: boolean; waiting: number } {
    return { free: this.takers().some(({ id }) => !this.busy(id, open)), waiting: open.filter((job) => shared(job) && !this.holder(job)).length };
  }
  private busy(machine: string, open: readonly CloudJob[]): boolean { return open.some((job) => (shared(job) ? this.holder(job) : job.machine) === machine); }

  /** Starts a further machine when a job waits that none of the ready ones can take now. */
  grow(open: readonly CloudJob[]): void {
    for (const id of this.taken.keys()) if (!open.some((job) => job.id === id && shared(job))) this.taken.delete(id);
    const all = this.deps.machines.list();
    if (!all.length || all.length >= this.allowed() || all.some(({ state }) => state !== 'ready') || this.deps.machines.startsNow() || this.deps.mayStart?.() === false) return;
    if (this.before(open).waiting && all.every(({ id }) => this.busy(id, open))) this.deps.machines.another();
  }

  view(open: readonly CloudJob[]): CloudLineView {
    const line = this.machines();
    return { machines: this.allowed(), waiting: open.filter((job) => this.place(job, line) === undefined).length };
  }
  /** Every machine with the jobs that are its own; one above the number rests. */
  views(open: readonly CloudJob[]): CloudMachineView[] {
    const line = this.machines();
    return this.deps.machines.views(open.map((job) => ({ ...job, machine: this.place(job, line) ?? '' })))
      .map((view, at) => (at < line.length ? view : { ...view, rests: true as const }));
  }
}
