// 6.1.12: further cloud machines beside the person's own. An agent asks for one with its job (cloud.run machine: "new"); it
// comes when no machine is free and those on their way do not cover the jobs that wait, on the plan of the machine that
// stands. The person's start of the first one is the yes for these: without a set-up machine, after "Stop all", and while that
// plan is signed out, used up or switched off, none is started, and the agent reads why. The plan's own row says so too: a
// machine hears of it only at its next call. A start that failed is not repeated by itself, and one whose turn comes when no job
// needs it is called off; both leave their reason at the job it was asked for with. How long starts take here is timed.
// One without a job for half an hour goes again, never the first in the list, never the last usable one. "Goes" means that
// this PC forgets it: Claude Code has no command that ends a session, so it stays, asleep, in the person's Claude account.
// Owns: when a further machine comes and when it goes. Never: opens a window or writes a record (cloud/machines.ts), gives a
// machine a job (cloud/line.ts), or deletes anything in the Claude account.

import { CLOUD_FACTS, hasSession, type CloudJob, type CloudMachine } from '../../shared/model/cloud-machine.ts';
import { holdRefusal, switchedOff, type Account } from '../../shared/model/providers.ts';
import { CLOUD_TEXT, machineText, planOffText, planPauseText, planReserveText } from '../../shared/text/cloud-text.ts';
import { holdOf } from '../accounts/plan-hold.ts';
import type { Logger } from '../contracts.ts';
import type { KvRepo } from '../store/kv.ts';
import type { CloudJobs } from './jobs.ts';
import type { CloudLine } from './line.ts';
import type { CloudClock, CloudMachines } from './machines.ts';

export interface FurtherDeps {
  machines: Pick<CloudMachines, 'list' | 'get' | 'further' | 'remove'>;
  kv: Pick<KvRepo, 'get' | 'set'>;
  jobs: Pick<CloudJobs, 'list' | 'expects'> & { line: CloudLine; open(): CloudJob[]; /** It works on a job or reads an output. */ works(machine: string): boolean };
  /** A plan as it stands now; undefined when it is not here any more. */
  account(id: string): Account | undefined;
  /** Aborted while "Stop all" is on; after the Resume it is a new one (agents/work-stop.ts). */
  stopSignal(): AbortSignal | undefined;
  clock: CloudClock;
  /** A time as an agent reads it. */
  time(at: number): string;
  log: Pick<Logger, 'info'>;
  /** How long a further machine stays without a job. */
  idleMs?: number;
}

/** How long an agent's call waits to hear whether its start was refused, and how often it looks. */
const SETTLE_MS = 40_000;
const SETTLE_PACE = 1_000;
/** The last starts of further machines on this PC, in seconds. */
const TOOK = { ns: 'cloud.facts', key: 'starts', keep: 3 };

export class FurtherMachines {
  private readonly deps: FurtherDeps;
  private nap?: AbortController;
  /** When a machine was last seen at work; after a restart its transcript tells (activeAt). */
  private readonly worked = new Map<string, number>();
  /** The starts asked for since Autark runs: only these are timed. */
  private readonly begun = new Map<string, number>();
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
    return why && `${why}; further cloud machines start only on the plan of ${base.name}.`;
  }

  /** What holds the plan itself back; its windows count as for the small model the session runs on (cloud/claude/channel.ts). */
  private planHolds(id: string, clock: (at: number) => string): string | undefined {
    const plan = this.deps.account(id); const now = this.deps.clock.now();
    if (!plan || plan.state === 'needs_login') return machineText({ state: 'signed_out', since: now, jobs: [] }, clock);
    if (switchedOff(plan)) return planOffText(plan.hold && holdRefusal(plan.hold).state);
    const hold = holdOf(plan, now, 'haiku');
    if (hold?.reserve) return planReserveText(clock(hold.until));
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
    const machine = this.deps.machines.further(this.base()!.account, (one) => {
      const why = stop?.aborted ? 'the person stopped all agent work' : this.needless(one);
      if (why) this.over(one, `was called off: ${why}`);
      return !why;
    });
    this.begun.set(machine.id, machine.startedAt);
    return { machine };
  }

  /** Asked right before its window opens, which may be minutes later: why no job needs it any more; undefined when one still waits
   *  that no earlier start covers. */
  private needless(machine: CloudMachine): string | undefined {
    const refusal = this.refusal(this.deps.time);
    if (refusal) return refusal.replace(/\.$/, '');
    if (this.base()?.account !== machine.account) return "the person's cloud machine runs on another plan now"; // not the one that was judged
    const earlier = this.deps.machines.list().filter((one) => one.state === 'starting' && one.id !== machine.id && one.startedAt <= machine.startedAt).length;
    const { waiting } = this.deps.jobs.line.counts(this.deps.jobs.open());
    return waiting > earlier ? undefined : waiting ? 'those starting before it are enough for the jobs that wait' : 'no job waited for a machine any more';
  }

  /** How long the last starts here took, the newest last. */
  startSeconds(): readonly number[] { return this.deps.kv.get<number[]>(TOOK.ns, TOOK.key) ?? []; }

  /** Keeps with the job a start was asked for with what ended that start, for its agent. */
  private over({ id, startedAt }: Pick<CloudMachine, 'id' | 'startedAt'>, over: string): void {
    for (const { id: job, further } of this.deps.jobs.list()) if (further?.id === id && further.at === startedAt && !further.over) this.deps.jobs.expects(job, { ...further, over });
  }

  /** What became of the starts that were on their way. */
  private follow(): void {
    const { machines, jobs, clock, kv, time } = this.deps;
    const same = (id: string, at: number) => { const machine = machines.get(id); return machine?.startedAt === at ? machine : undefined; };
    for (const [id, at] of this.begun) {
      const state = same(id, at)?.state;
      if (state === 'starting') continue;
      this.begun.delete(id);
      if (state === 'ready') kv.set(TOOK.ns, TOOK.key, [...this.startSeconds(), Math.round((clock.now() - at) / 1000)].slice(-TOOK.keep), clock.now());
    }
    for (const { id: job, further } of jobs.list()) {
      if (!further || further.over) continue;
      const machine = same(further.id, further.at);
      if (!machine) this.over({ id: further.id, startedAt: further.at }, 'was called off: it was removed in Settings › Devices');
      else if (machine.state === 'ready') jobs.expects(job);
      else if (machine.state !== 'starting') this.over(machine, `failed: ${machineText({ ...machine, jobs: [] }, time).replace(/\.$/, '')}`);
    }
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
    if (this.closed) return;
    this.follow(); // first: what it writes looks again by itself
    this.nap?.abort();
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
