// 2.1.256: a machine that was out of reach is looked at again by itself while a job waits in the line. Until then only a person's
// "Check again" did that: on 24.12.2026 sixteen of twenty machines stood as not reachable though each was set up, for the look had
// failed on this PC and not the machine, and the jobs waited for hours beside them.
// One look at a time over all machines, each after the pauses of PACE.work since it failed or was last looked at here. A look reads
// the session and calls no model. One that is answered makes the machine usable, and the line goes on with it.
// Owns: when such a machine is looked at again. Never: starts one anew, which would lose its session; judges a look
// (cloud/machines.ts); or looks while no job waits, on a plan that is switched off, or at a machine whose own loop is with it (cloud/jobs.ts).

import { againIn, PACE } from '../../shared/flow/again.ts';
import { hasSession } from '../../shared/model/cloud-machine.ts';
import type { CloudJobs } from './jobs.ts';
import type { CloudClock, CloudMachines } from './machines.ts';

export interface LookAgainDeps {
  machines: Pick<CloudMachines, 'list' | 'check'>;
  jobs: Pick<CloudJobs, 'open' | 'line' | 'works'>;
  clock: CloudClock;
}

export class LookAgain {
  private readonly deps: LookAgainDeps;
  /** The looks at a machine since it is out of reach, and when the last one ended. */
  private readonly looks = new Map<string, { count: number; at: number }>();
  private timer = new AbortController();
  private busy = false;
  constructor(deps: LookAgainDeps) { this.deps = deps; }

  /** A machine or a job changed: the next look is planned anew. */
  plan(): void {
    if (this.busy) return; // planned once that look is over
    this.timer.abort();
    const next = this.next();
    if (!next) return;
    this.timer = new AbortController();
    void this.later(next.at - this.deps.clock.now(), this.timer.signal).catch(() => {}); // a store that is locked just then: the next change plans anew
  }

  close(): void { this.busy = true; this.timer.abort(); }

  private async later(ms: number, signal: AbortSignal): Promise<void> {
    try { await this.deps.clock.sleep(Math.max(0, ms), signal); } catch { return; }
    if (signal.aborted) return;
    const next = this.next(); // the line may have moved without a change of a row
    if (!next || next.at > this.deps.clock.now()) { this.plan(); return; }
    this.busy = true;
    try { await this.deps.machines.check(next.id); } catch { /* removed meanwhile */ }
    if (signal.aborted) return; // closed
    this.looks.set(next.id, { count: (this.looks.get(next.id)?.count ?? 0) + 1, at: this.deps.clock.now() });
    this.busy = false;
    this.plan();
  }

  /** The machine whose turn is first, and when. One whose own loop is with it is asked about again a little later: no change tells of that loop's end. */
  private next(): { id: string; at: number } | undefined {
    const { machines, jobs, clock } = this.deps;
    const lost = machines.list().filter((machine) => machine.state === 'failed' && hasSession(machine));
    for (const id of this.looks.keys()) if (!lost.some((machine) => machine.id === id)) this.looks.delete(id);
    if (!jobs.open().some((job) => jobs.line.waits(job))) return undefined;
    return lost.filter((machine) => machine.off === undefined).map(({ id, since }) => {
      const before = this.looks.get(id);
      return { id, at: jobs.works(id) ? clock.now() + againIn(1, PACE.work) : (before?.at ?? since) + againIn((before?.count ?? 0) + 1, PACE.work) };
    }).sort((a, b) => a.at - b.at)[0];
  }
}
