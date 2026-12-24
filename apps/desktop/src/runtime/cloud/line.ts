// 6.1.12: one line of jobs for all cloud machines. A queued job belongs to no machine; the first free one that is usable takes
// the oldest. One that names an earlier job (`after`) needs that job's files, so it waits for its machine alone and goes first
// there. While no machine is usable the likeliest one holds the line, so its loop waits or fails as with a single machine; a
// machine that becomes usable takes over what was only held. One whose plan is switched off is not usable, whatever its state.
// Who has a queued job is known in memory only: after a restart it waits again.
// A machine at work shows the end of its job only to a look, and until then the next job waits though the machine is free. So
// the pause between two looks is short while a job waits that this machine could take, and longer while only an agent waits.
// Owns: who takes the next job, what stands in the line now, and how soon a machine at work is looked at again. Never: starts a machine or lets one go (cloud/further.ts),
// sends anything, or changes a job's row (cloud/jobs.ts).

import { againIn } from '../../shared/flow/again.ts';
import { hasSession, limitUntil, type CloudJob, type CloudMachine, type CloudMachineView } from '../../shared/model/cloud-machine.ts';
import type { CloudClock, CloudMachines } from './machines.ts';

export interface LineDeps {
  machines: Pick<CloudMachines, 'list' | 'views'>;
  clock: CloudClock;
}

/** The machines as an agent weighs them, and how many jobs none of them does yet. */
export interface LineCounts { free: number; busy: number; starting: number; waiting: number }

/** Between two looks at a machine at work. A look is one Claude Code call of 4 to 17 s, so it is never sooner than the first
 *  step, and that step stays while a job waits. The pause was up to 120 s, and a machine stood free for 88 s a job (23.12.2026). */
const LOOK_PACE = { first: 15_000, max: 60_000 };

/** How soon a machine will do a job: 0 now. One without a session (its start failed, or it is gone) comes after one that is only out of reach. */
const RANK: Record<CloudMachine['state'], number> = { ready: 0, starting: 1, limit: 2, signed_out: 3, failed: 4 };
/** Waits in the line: no machine has it, or one only holds it. */
const shared = (job: CloudJob): boolean => job.state === 'queued' && !job.after;

export class CloudLine {
  private readonly deps: LineDeps;
  /** Queued job → the machine that prepares it. */
  private readonly taken = new Map<string, string>();
  constructor(deps: LineDeps) { this.deps = deps; }

  /** The machine a job without `after` most likely gets. */
  first(): CloudMachine | undefined { return this.takers()[0]; }

  /** Whether a machine does a job now; a limit that is over is tried again. */
  usable(machine: CloudMachine): boolean { return this.rank(machine) === 0; }
  private rank(machine: CloudMachine): number {
    const free = machine.state === 'limit' && this.deps.clock.now() >= limitUntil(machine);
    const rank = free ? 0 : RANK[machine.state] + (machine.state === 'failed' && !hasSession(machine) ? 1 : 0);
    return machine.off === undefined ? rank : Math.max(rank, RANK.signed_out); // only a person brings it back, as after a sign-out
  }

  /** The machines that take jobs now: every usable one, else the one that is usable soonest. */
  private takers(): CloudMachine[] {
    const line = this.deps.machines.list().map((machine) => ({ machine, rank: this.rank(machine) }));
    const best = Math.min(...line.map(({ rank }) => rank));
    return line.filter(({ rank }) => rank === best).slice(0, best ? 1 : undefined).map(({ machine }) => machine);
  }
  private takes(machine: string): boolean { return this.takers().some(({ id }) => id === machine); }

  /** What this machine does next: what it was handed, what needs its files, then the oldest of the line, which is its from here on. */
  next(machine: string, open: readonly CloudJob[]): CloudJob | undefined {
    for (const id of this.taken.keys()) if (!open.some((job) => job.id === id && shared(job))) this.taken.delete(id);
    const own = open.find((job) => job.machine === machine && job.state !== 'queued') ?? open.find((job) => job.machine === machine && job.after);
    if (own || !this.takes(machine)) return own;
    const job = open.find((one) => shared(one) && (this.holder(one) ?? machine) === machine);
    if (job) this.taken.set(job.id, machine);
    return job;
  }

  /** The machine that prepares a job of the line. One that takes none any more has lost it. */
  private holder(job: CloudJob): string | undefined { const machine = this.taken.get(job.id); return machine !== undefined && this.takes(machine) ? machine : undefined; }

  /** Whether a queued job is still this machine's: a usable one may have taken it. */
  holds(job: CloudJob, machine: string): boolean { return shared(job) ? this.holder(job) === machine : job.machine === machine; }
  /** Whether a job waits for this machine and for no other. */
  waitsFor(job: CloudJob, machine: string): boolean { return shared(job) ? this.takes(machine) : job.machine === machine; }
  /** Whether a job ends with this machine: one in the line only when no machine is left. */
  endsWith(job: CloudJob, machine: string): boolean { return shared(job) ? !this.deps.machines.list().length : job.machine === machine; }

  /** The pause before look number `looks` at a machine at work. */
  lookIn(machine: string, looks: number, open: readonly CloudJob[]): number { return againIn(this.wanted(machine, open) ? 1 : looks, LOOK_PACE); }
  /** Whether a job waits that this machine could take once its own is over. */
  private wanted(machine: string, open: readonly CloudJob[]): boolean {
    return open.some((job) => job.state === 'queued' && (job.after ? job.machine === machine : this.waits(job)));
  }

  // ---- what stands in the line, for readers

  /** The machine that does an open job, or will before any other; undefined while the job only waits. */
  private doer(job: CloudJob): string | undefined {
    if (!shared(job)) return job.machine;
    const machine = this.holder(job);
    return this.takers().some((one) => one.id === machine && this.usable(one)) ? machine : undefined;
  }
  /** The same, but with one machine that is always this one. */
  private place(job: CloudJob): string | undefined {
    const [only, more] = this.deps.machines.list();
    return this.doer(job) ?? (only && !more ? only.id : undefined);
  }

  /** Whether a job waits in the line and no machine does it yet. */
  waits(job: CloudJob): boolean { return shared(job) && this.doer(job) === undefined; }
  /** Whether a job that does not run yet waits for a plan that is switched off. */
  waitsOff(job: CloudJob): boolean {
    return (job.state === 'queued' || job.state === 'sent') && this.deps.machines.list().some((machine) => machine.off !== undefined && machine.state !== 'signed_out' && this.waitsFor(job, machine.id));
  }
  /** Whether an open job is this machine's, also one that waits for its files. */
  busy(machine: string, open: readonly CloudJob[]): boolean { return open.some((job) => this.doer(job) === machine); }

  /** Where an open job stands: on a machine or in the line, after so many others there. */
  stands(id: string, open: readonly CloudJob[]): { machine?: string; before: number } {
    const at = open.findIndex((job) => job.id === id);
    const machine = at < 0 ? undefined : this.place(open[at]);
    return { ...(machine === undefined ? {} : { machine }), before: open.slice(0, Math.max(0, at)).filter((job) => this.place(job) === machine).length };
  }

  counts(open: readonly CloudJob[]): LineCounts {
    const all = this.deps.machines.list();
    const usable = all.filter((machine) => this.usable(machine));
    const busy = usable.filter(({ id }) => this.busy(id, open)).length;
    return { free: usable.length - busy, busy, starting: all.filter(({ state }) => state === 'starting').length, waiting: open.filter((job) => this.waits(job)).length };
  }

  /** Every machine with the jobs that are its own. */
  views(open: readonly CloudJob[]): CloudMachineView[] { return this.deps.machines.views(open.map((job) => ({ ...job, machine: this.place(job) ?? '' }))); }
}
