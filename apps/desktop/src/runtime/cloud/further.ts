// 6.1.12: further cloud machines beside the person's own. An agent asks for one with its job (cloud.run machine: "new"); it
// comes when no machine is free and those on their way do not cover the jobs that wait, on the plan of the machine that
// stands. The person's start of the first one is the yes for these: without a set-up machine, after "Stop all", and while that
// plan is signed out, used up or switched off, none is started, and the agent reads why. The plan's own row says so too: a
// machine hears of it only at its next call. A start that failed is not repeated by itself.
// One without a job for half an hour goes again, never the first in the list, never the last usable one. "Goes" means that
// this PC forgets it: Claude Code has no command that ends a session, so it stays, asleep, in the person's Claude account.
// Owns: when a further machine comes and when it goes. Never: opens a window or writes a record (cloud/machines.ts), gives a
// machine a job (cloud/line.ts), or deletes anything in the Claude account.

import { CLOUD_FACTS, hasSession, type CloudJob, type CloudMachine } from '../../shared/model/cloud-machine.ts';
import { holdRefusal, type Account } from '../../shared/model/providers.ts';
import { CLOUD_TEXT, machineText, planOffText, planPauseText } from '../../shared/text/cloud-text.ts';
import { holdOf } from '../accounts/plan-hold.ts';
import type { Logger } from '../contracts.ts';
import type { CloudLine } from './line.ts';
import type { CloudClock, CloudMachines } from './machines.ts';

export interface FurtherDeps {
  machines: Pick<CloudMachines, 'list' | 'get' | 'further' | 'remove'>;
  jobs: { line: CloudLine; open(): CloudJob[]; /** It works on a job or reads an output. */ works(machine: string): boolean };
  /** A plan as it stands now; undefined when it is not here any more. */
  account(id: string): Account | undefined;
  /** Aborted while "Stop all" is on; after the Resume it is a new one (agents/work-stop.ts). */
  stopSignal(): AbortSignal | undefined;
  clock: CloudClock;
  log: Pick<Logger, 'info'>;
  /** How long a further machine stays without a job. */
  idleMs?: number;
}

/** How long an agent's call waits to hear whether its start was refused, and how often it looks. */
const SETTLE_MS = 40_000;
const SETTLE_PACE = 1_000;

export class FurtherMachines {
  private readonly deps: FurtherDeps;
  private nap?: AbortController;
  /** When a machine was last seen at work; after a restart its transcript tells (activeAt). */
  private readonly worked = new Map<string, number>();
  private closed = false;
  constructor(deps: FurtherDeps) { this.deps = deps; }

  /** The machine that proves the person's yes: set up once, and its session still there. */
  private base(): CloudMachine | undefined { return this.deps.machines.list().find(hasSession); }

  /** Why no further machine can be started now, for the agent that asks; undefined when one can. */
  refusal(clock: (at: number) => string): string | undefined {
    if (this.deps.stopSignal()?.aborted) return 'The person stopped all agent work.';
    const all = this.deps.machines.list();
    if (!all.length) return CLOUD_TEXT.none;
    const base = this.base();
    if (!base) return `The person's own cloud machine is not set up (${machineText({ ...all[0], jobs: [] }, clock)}), and further ones start only beside it.`;
    const held = all.find((machine) => machine.account === base.account && (machine.state === 'signed_out' || (machine.state === 'limit' && !this.deps.jobs.line.usable(machine))));
    const why = held ? machineText({ ...held, jobs: [] }, clock) : this.planHolds(base.account, clock);
    return why && `${why}; that holds for all cloud machines.`;
  }

  /** What holds the plan itself back; its windows count as for the small model the session runs on (cloud/claude/channel.ts). */
  private planHolds(id: string, clock: (at: number) => string): string | undefined {
    const plan = this.deps.account(id); const now = this.deps.clock.now();
    if (!plan || plan.state === 'needs_login') return machineText({ state: 'signed_out', since: now, jobs: [] }, clock);
    if (!plan.enabled || plan.state === 'disabled') return planOffText(plan.hold && holdRefusal(plan.hold).state);
    const hold = holdOf(plan, now, 'haiku');
    return hold && (hold.limited ? machineText({ state: 'limit', since: now, freeAt: hold.until, jobs: [] }, clock) : planPauseText(clock(hold.until)));
  }

  /** Starts one more, unless one is free or enough are on their way. `extra`: jobs about to join the line. */
  start(extra: number, clock: (at: number) => string): { machine: CloudMachine } | { none: string } {
    const refusal = this.refusal(clock);
    if (refusal) return { none: `No further cloud machine was started: ${refusal}` };
    const { free, starting, waiting } = this.deps.jobs.line.counts(this.deps.jobs.open());
    if (free) return { none: 'A cloud machine is free, so no further one was started.' };
    if (waiting + extra <= starting) return { none: `${starting === 1 ? '1 cloud machine is' : `${starting} cloud machines are`} starting already, enough for the jobs that wait, so no further one was started.` };
    const stop = this.deps.stopSignal(); // the one of now: a "Stop all" ends this start also when the person resumes before its window
    return { machine: this.deps.machines.further(this.base()!.account, (machine) => !stop?.aborted && this.needed(machine)) };
  }

  /** Asked right before its window opens, which may be minutes later: does a job still wait that no earlier start covers? */
  private needed(machine: CloudMachine): boolean {
    if (this.refusal(String) || this.base()?.account !== machine.account) return false; // the plan it would run on is not the one that was judged
    const earlier = this.deps.machines.list().filter((one) => one.state === 'starting' && one.id !== machine.id && one.startedAt <= machine.startedAt).length;
    return this.deps.jobs.line.counts(this.deps.jobs.open()).waiting > earlier;
  }

  /** The machine as it stands once its start got through or was refused, or after a short while; undefined: not needed any more. */
  async settled(machine: CloudMachine, signal: AbortSignal): Promise<CloudMachine | undefined> {
    const until = this.deps.clock.now() + SETTLE_MS;
    for (;;) {
      const now = this.deps.machines.get(machine.id);
      if (now?.key !== machine.key) return undefined;
      if (now.session || now.state !== 'starting' || this.closed || signal.aborted || this.deps.clock.now() >= until) return now;
      await this.deps.clock.sleep(SETTLE_PACE, signal).catch(() => undefined);
    }
  }

  /** Lets the first idle machine go, else looks again when the next one is due. Called on every change of a machine or a job. */
  look(): void {
    this.nap?.abort();
    if (this.closed) return;
    const { machines, jobs, clock, idleMs = CLOUD_FACTS.idleMinutes * 60_000 } = this.deps;
    const open = jobs.open(); const now = clock.now(); const all = machines.list();
    for (const { id } of all) if (jobs.line.busy(id, open) || jobs.works(id)) this.worked.set(id, now);
    const usable = all.filter((machine) => jobs.line.usable(machine)).length;
    if (!usable || open.some((job) => jobs.line.waits(job))) return;
    // One that failed with its session does no work and is never started anew by an agent: left alone, such rows would pile up.
    const spare = (machine: CloudMachine) => (jobs.line.usable(machine) ? usable > 1 : machine.state === 'failed' && machine.session !== undefined);
    const [next] = all.slice(1).filter(spare)
      .map((machine) => ({ machine, at: Math.max(machine.since, machine.activeAt ?? 0, this.worked.get(machine.id) ?? 0) + idleMs }))
      .sort((a, b) => a.at - b.at);
    if (!next) return;
    if (next.at <= now) { // its removal is a change, which looks again
      this.deps.log.info('cloud machine without work let go', { name: next.machine.name, session: next.machine.session });
      machines.remove(next.machine.id);
      return;
    }
    const nap = new AbortController();
    this.nap = nap;
    void clock.sleep(next.at - now, nap.signal).then(() => { if (!nap.signal.aborted) this.look(); }, () => undefined);
  }

  close(): void { this.closed = true; this.nap?.abort(); }
}
