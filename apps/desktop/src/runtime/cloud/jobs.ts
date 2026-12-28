// 2.1.107: whole jobs for the cloud machines. One job at a time per machine (cloud/line.ts says which), and one message at a time: what reaches a sleeping
// or busy machine close together arrives there as one text (measured). The way of a job:
//   hand over   its files, then the script; the runner answers "running", or "end" at once when it took less than 20 s
//   keep awake  a machine nobody waits on sleeps after five minutes and takes the job with it. So the model there is asked to
//               run one waiting command (its turn goes on while this PC is off, and a stop still gets through); when that turn
//               ends too early, the message hook itself waits instead
//   the end     only a signed line of the runner (cloud/marker.ts) says how it ended. After the job's time and two minutes the
//               machine is asked once more before the job counts as failed – never by the clock alone
//   results     the named files, piece by piece, each checked by its sha256, into the job's own folder here
// How a message goes out and is repeated stands in cloud/calls.ts, the hand-over with a plan that is switched off meanwhile in
// cloud/hand-over.ts; the job's id makes every repeat safe (it runs once). A stop goes out as soon as a send gets through, whatever
// the looks do. While the plan is signed out or used up the jobs stay and nothing is started here; if that lasts, whoever waits for
// one hears so (cloud/held.ts). One that went out keeps its time without internet too. A loop runs only while a job is open; its agent
// is woken once at the end, or the part that started it has the end (compose/cloud.ts wake).
// Owns: a job from the call to its one wake (kv cloud.jobs), and when the machine is looked at meanwhile. Never: ends a job on a
// model's text or on the clock alone, keeps a script once the machine has it, runs or reads what came back.

import { againIn } from '../../shared/flow/again.ts';
import { OPEN_JOB, overAt, replaced, type CloudJob, type CloudMachine, type JobWhy } from '../../shared/model/cloud-machine.ts';
import type { Logger } from '../contracts.ts';
import type { KvRepo } from '../store/kv.ts';
import { answerFor, ending } from './answers.ts';
import { piecesOf, resultsOf, type Ask } from './bring-back.ts';
import { ANSWER_MS, Calls, noWay } from './calls.ts';
import { CloudError, type MachineChannel } from './channel.ts';
import type { Transcript } from './claude/transcript.ts';
import type { JobFiles } from './files.ts';
import { handOver, type Way } from './hand-over.ts';
import { Standstill } from './held.ts';
import { Closed, Halted, ignoreSilence, JobOver, Moved, Silent, Unkept } from './job-faults.ts';
import { CloudLine, type LineDeps } from './line.ts';
import type { CloudClock, CloudMachines } from './machines.ts';
import { bytesOf, type Marker } from './marker.ts';
import { cancelMessage, holdMessage, waitMessage } from './messages.ts';
import { OWED_PACE, OwedStop } from './owed-stop.ts';

export interface JobDeps {
  kv: Pick<KvRepo, 'get' | 'set' | 'delete' | 'list'>;
  channel: MachineChannel;
  machines: Pick<CloudMachines, 'get' | 'seen' | 'fault'> & LineDeps['machines'];
  files: JobFiles;
  /** Stores the wake of the job's agent, or gives the end to the part that started it; the job is handled once this returned. */
  wake(job: CloudJob): void;
  /** Somebody else stopped a job, for this reason, and who started it hears so: a part, which may wait for it, or after
   *  "Stop all" the agent. Handled once this returned and the job no longer keeps the reason, both in one (`whole`); else it is
   *  told of later, also after a restart. */
  stopped?(job: CloudJob, why: string): void;
  /** Runs `act` so that all it writes is kept, or nothing of it: one transaction of the database the rows lie in. */
  whole(act: () => void): void;
  /** Its end cannot come before the person signs the plan of `machine` in, or switches it on, again: its agent, or the part that
   *  started it, hears so once and waits no longer. The job stays, and its end is told as ever. */
  held?(job: CloudJob, machine: CloudMachine): void;
  /** It is to stop, or it goes on: what `held` told whoever waits for it no longer holds, and nobody who has not read it yet still reads it. */
  unheld?(job: CloudJob): void;
  /** Whether this job's end brings its agent back; what a finished part left running wakes nobody. */
  comesBack?(job: CloudJob): boolean;
  changed(machine: string): void;
  /** What a job printed as it may be kept and shown here: keys masked, invisible characters out. */
  clean(text: string): string;
  clock: CloudClock;
  log: Pick<Logger, 'warn'>;
}

export { HELD_MS } from './held.ts';

const NS = 'cloud.jobs';
/** The name of a pause that belongs to no machine. */
const OWED = 'owed stop';
/** A hook may wait 7,200 s (job-bundle.ts); it ends before that by itself. */
const HOLD_SECONDS = 7_000;
const KEEP_JOBS = 20;

export class CloudJobs {
  readonly line: CloudLine;
  private readonly deps: JobDeps;
  private readonly loops = new Map<string, Promise<void>>();
  private readonly calls: Calls;
  private readonly still: Standstill;
  private closed = false;
  private owing = false;
  private readonly owed = new OwedStop({ kv: () => this.deps.kv, now: () => this.deps.clock.now(), open: () => (this.closed ? [] : this.open()), halt: (job, why) => { this.halt(job, why); }, log: () => this.deps.log });
  constructor(deps: JobDeps) {
    this.deps = deps; this.line = new CloudLine(deps);
    const tell = (job: CloudJob, machine: CloudMachine, since: number) => { deps.held?.(job, machine); this.save({ ...(this.get(job.id) ?? job), machine: machine.id, held: since }); };
    const goesOn = (job: CloudJob) => { this.unheld(job); this.save({ ...(this.get(job.id) ?? job), held: undefined }); };
    this.still = new Standstill({ machines: deps.machines, line: this.line, open: () => this.open(), tell, goesOn, clock: deps.clock, log: deps.log });
    // A job that went out goes on there without this PC's internet, so until its time is over no failed call ends it.
    const patience = (machine: string) => { const job = this.open().find((one) => one.machine === machine && one.state !== 'queued' && !one.unsent); return job ? overAt(job) : 0; };
    this.calls = new Calls({ channel: deps.channel, machines: deps.machines, clock: deps.clock, standstill: (machine) => this.still.wait(machine), patience });
  }

  list(): CloudJob[] { return this.deps.kv.list<CloudJob>(NS).map((row) => row.value).sort((a, b) => a.at - b.at); }
  get(id: string): CloudJob | undefined { return this.deps.kv.get<CloudJob>(NS, id); }
  open(): CloudJob[] { return this.list().filter((job) => OPEN_JOB.has(job.state)); }

  add(job: CloudJob): void { this.owed.given(); this.save({ ...job, at: Math.max(job.at, (this.list().at(-1)?.at ?? 0) + 1) }); this.spread(); } // the end of the line, also behind one of the same millisecond

  /** What stands of the further machine asked for with a job; without `further` nothing is left to tell. */
  expects(id: string, further?: CloudJob['further']): void { const job = this.get(id); if (job) this.save({ ...job, further }); }

  /** Every free machine takes its next job, also one that became usable; one at work is looked at sooner when a job waits for it. */
  spread(): void {
    if (this.closed) return;
    for (const { id } of this.deps.machines.list()) this.go(id);
    this.calls.naps.replan(); this.still.watch();
  }

  /** Ends a job on the word of its agent or the person; nobody is woken for it. `why`: the part that started it reads this
   *  and goes on; none when that part ended it itself or is stopped. */
  stop(id: string, why?: string): CloudJob | undefined {
    const job = this.get(id);
    return job && OPEN_JOB.has(job.state) && !job.stopping ? this.halt(job, job.splitId ? why : undefined) : job;
  }
  /** `notice`: why, for whoever started it. It is written with the stop itself, so no crash in between loses it. */
  private halt(job: CloudJob, notice?: string): CloudJob | undefined {
    if (job.state === 'queued') this.finish(job, { state: 'stopped', notice });
    else this.save({ ...job, stopping: true, notice });
    this.unheld(job); // only now: had Autark ended before the stop was kept, the job would go on and its agent not know that it stands still
    this.poke(job.machine); this.say(job.id);
    return this.get(job.id);
  }

  /** The person stopped all agent work: every job ends, also one without a task, and whoever started it reads `why` once. A part
   *  that still works is stopped with it, and what stood there for it goes then (splits/commands.ts drop). Throws when a stop could not be kept (owed-stop.ts). */
  stopAll(why: string): void {
    if (this.closed) return; // the next start gives it again
    try { this.owed.all(why); } catch (error) { this.oweAgain(); for (const { machine } of this.open()) this.poke(machine); throw error; } // a loop that waits for a person would not try again before that one comes
  }
  /** Tries now what a "Stop all" could not keep: right before the Resume takes its latch away, which gave it again after a restart. */
  retryStops(): void { if (!this.closed) this.owed.retry(); }
  /** What is owed is tried again whatever the loops do: one may work for hours on a job given later. */
  private oweAgain(tries = 1): void {
    if (this.owing || !this.owed.owes) return;
    this.owing = true;
    this.calls.nap(OWED, againIn(tries, OWED_PACE)).then(() => { this.owing = false; this.retryStops(); this.oweAgain(tries + 1); }).catch(() => {}); // closed: after the next start
  }
  /** That stop came while this job's files were read; it is told like the others. Its first row is an ended one: after a queued one, a crash would run it. */
  addStopped(job: CloudJob, why: string): void { this.save({ ...job, script: undefined, state: 'stopped', endedAt: this.deps.clock.now(), told: true, notice: why }); this.unfile(job); this.say(job.id); }
  private unheld(job: CloudJob): void { try { this.deps.unheld?.(job); } catch (error) { this.deps.log.warn('cloud job wait not taken back', { error: String(error) }); } }
  /** Tells of a stop and marks it as told, in one: with a mark that could not be kept it was told again after a restart (6.1.22).
   *  The stop itself is kept by then, so what fails here is none of it: it is told later. */
  private say(id: string, tries = 1): void {
    const job = this.get(id);
    if (!job?.notice || this.closed) return;
    const { notice } = job;
    try {
      this.deps.whole(() => { this.deps.stopped?.(job, notice); this.deps.kv.set(NS, id, { ...(this.get(id) ?? job), notice: undefined }, this.deps.clock.now()); });
    } catch (error) {
      this.deps.log.warn('cloud job stop not told yet', { error: String(error) });
      this.calls.nap(`${OWED} ${id}`, againIn(tries, OWED_PACE)).then(() => { this.say(id, tries + 1); }).catch(() => {}); // closed: it is told after the next start
      return;
    }
    this.changed(job.machine);
  }

  /** Whether a job stands still until a person frees its plan, and whoever waits for it was told. Its mark alone may be of an earlier wait. */
  stands(job: CloudJob): boolean { return this.still.holds(job); }

  /** Rest would delay a stop while the script may still run there. A job that never left here needs no machine. */
  needsStop(now: number): boolean {
    return this.open().some((job) => job.state !== 'queued' && !job.unsent && now < overAt(job)
      && (job.stopping || this.owed.has(job)) && !this.stands(job)
      && this.deps.machines.get(job.machine)?.state !== 'signed_out'); // once stopping, no new held notice goes out (held.ts)
  }

  /** Whether a job will still wake this agent on that task (the task's turn-end check). One that waits for a person, who
   *  signs the plan in or switches it on, does not: the task is reminded like any other. */
  openFor(agentId: string, taskId: string): boolean { return this.open().some((job) => job.agentId === agentId && job.taskId === taskId && !job.stopping && !this.stands(job) && (this.deps.comesBack?.(job) ?? true)); }

  /** The person stopped the task, or it was dropped: its jobs end and wake nobody; a part that waits for one reads `why`.
   *  `drop`: the drop it stands under; a job given after that one goes on. */
  stopOf(taskId: string, why?: string, drop?: number): void { for (const job of this.open()) if (job.taskId === taskId && (drop === undefined || job.drop !== drop)) this.stop(job.id, why); }

  /** The person removed the machine: its open jobs have no place any more. The line goes on while there is another one. */
  drop(machine: string): void {
    this.retryStops(); // a stop that is still owed comes first: it is why the job ended, not the machine that is gone
    for (const job of this.open()) if (this.line.endsWith(job, machine)) this.finish(job, { state: 'failed', why: job.stopping ? 'not_stopped' : 'gone' });
    this.poke(machine);
  }

  /** A loop that waits for its machine looks again. */
  poke(machine: string): void { this.calls.naps.poke(machine); }

  /** After a start of Autark: open jobs are looked after again, and an end or a stop nobody was told of is told once. */
  recover(): void {
    this.retryStops(); this.oweAgain(); // what a "Stop all" of the run before still owes, also when its Resume came since
    for (const job of this.list()) {
      if (job.stopping || job.state === 'stopped') this.unheld(job); // Autark may have ended right after it kept the stop
      if (job.notice) this.say(job.id); else if (!OPEN_JOB.has(job.state) && !job.told) this.tell(job);
    }
    for (const machine of new Set(this.open().map((job) => job.machine))) if (!this.deps.machines.get(machine)) this.drop(machine);
    this.spread();
  }

  close(): void { this.closed = true; this.calls.close(); this.still.end(); }

  /** Whether something runs with this machine: a job, or a read of an output. */
  works(machine: string): boolean { return this.loops.has(machine); }

  /** Settles once no job is open (tests, and a proof that waits for the end). */
  async idle(): Promise<void> { while (this.loops.size) await Promise.allSettled(this.loops.values()); }

  /** A part of what an ended job printed. The machine wakes for it. */
  async output(job: CloudJob, from: number, bytes: number): Promise<{ text: string; from: number; size: number }> {
    if (this.loops.has(job.machine)) throw new CloudError('other', 'The machine works on a job; its other outputs can be read after that.');
    const ask = this.asks(job);
    let found: { text: string; from: number; size: number } | undefined;
    await this.alone(job.machine, async () => {
      const data = await piecesOf(ask, job, undefined, from, bytes);
      found = { text: this.deps.clean(data.bytes.toString('utf8')), from, size: data.size };
    }).catch((error) => { this.go(job.machine); throw error; }); // a job given meanwhile waits for this look, not for its success
    if (!found) throw new CloudError('other', 'The machine did not answer.');
    return found;
  }

  // ---- one machine's loop

  private go(machine: string): void {
    if (this.closed || this.loops.has(machine) || !this.line.next(machine, this.open())) return; // no loop without a job: it counts as work
    void this.alone(machine, () => this.inTurn(machine)).catch((error) => { if (!(error instanceof Closed)) this.deps.log.warn('cloud jobs stopped', { error: String(error) }); });
  }

  /** One job after the other. A step that fails on this PC, as a row that cannot be kept, ends nothing: it is taken up again a while later. */
  private async inTurn(machine: string): Promise<void> {
    for (let failed = 0; ;) {
      try {
        const job = this.next(machine);
        if (!job) return;
        await (this.stays(job) ? this.calls.nap(machine, () => (this.other(machine) ? 0 : this.owed.pause())) : this.one(job));
        failed = 0;
      } catch (error) {
        if (error instanceof Closed) throw error;
        this.deps.log.warn('cloud jobs held up', { error: String(error) });
        await this.calls.nap(machine, againIn(failed += 1, OWED_PACE));
      }
    }
  }

  /** One thing at a time per machine; what was added meanwhile starts after it. */
  private alone(machine: string, work: () => Promise<void>): Promise<void> {
    const over = () => { this.loops.delete(machine); this.calls.forget(machine); };
    this.loops.set(machine, Promise.resolve()); // from its first step on: that one may change a machine, which asks for loops
    const run = work().then(() => { over(); this.go(machine); }, (error) => { over(); throw error; });
    this.loops.set(machine, run);
    return run;
  }
  /** Its stop is owed and nothing of it can run there: it stands still here until that stop can be kept. */
  private stays(job: CloudJob): boolean { return (job.state === 'queued' || job.unsent === true) && this.owed.has(job); }
  /** What this machine can do now: a job that only stands still for its owed stop holds up none behind it (6.1.22). */
  private other(machine: string): CloudJob | undefined { return this.line.next(machine, this.open().filter((job) => !this.stays(job))); }
  private next(machine: string): CloudJob | undefined {
    if (this.closed) return undefined;
    this.retryStops();
    const job = this.other(machine) ?? this.line.next(machine, this.open());
    if (!job || job.machine === machine || this.owed.has(job)) return job; // an owed stop: the job only stands still here, and a save would fail like the stop did
    this.save({ ...job, machine });
    return this.get(job.id);
  }

  private async one(job: CloudJob): Promise<void> {
    try {
      const end = await this.toItsEnd(job); this.retryStops();
      const results = this.get(job.id)?.stopping ? [] : await resultsOf({ asks: () => this.asks(job), files: this.deps.files, closed: () => this.closed }, job, end);
      const why = end.fields.why;
      this.finish(job, {
        state: why === 'cancelled' ? 'stopped' : why === 'exit' && end.fields.exit === '0' ? 'done' : 'failed',
        exit: Number(end.fields.exit), ms: Number(end.fields.ms), out: Number(end.fields.out), tail: this.deps.clean(bytesOf(end.fields.tail).toString('utf8')), results,
        ...(why === 'timeout' ? { why: 'timeout' } : end.fields.exit !== '0' ? { why: 'exit' } : {}),
      });
    } catch (error) {
      if (error instanceof Closed || this.closed) throw new Closed();
      if (error instanceof Unkept) throw error; // nothing is known against the job (inTurn)
      if (error instanceof Moved) { this.spread(); return; }
      if (error instanceof Halted && this.stays(this.get(job.id) ?? job)) return;
      this.retryStops(); // a stop that can be kept only now is still what ended it
      const [why, detail] = this.verdict(job, error);
      this.finish(job, { state: 'failed', why, ...(detail ? { detail } : {}) });
    }
  }
  /** What a way that broke off says about the job. "Not sent" only when nothing of it can run there. */
  private verdict(job: CloudJob, error: unknown): [JobWhy, string?] {
    if (error instanceof JobOver) return [error.why, error.detail];
    const now = this.get(job.id); const words = error instanceof Error ? error.message : String(error);
    if (now?.stopping) return ['not_stopped']; // no word of its end came: it may run on there
    if (error instanceof CloudError && error.fault === 'gone') return ['gone', words];
    if (now?.state === 'running') return ['no_result', words];
    if (now?.state !== 'sent' || (now.unsent && words)) return ['not_sent', words];
    return [error instanceof Silent ? 'no_answer' : 'unknown', words];
  }

  /** Another machine took it while this one held it. */
  private moved(job: CloudJob): boolean { const now = this.get(job.id); return !!now && now.machine !== job.machine; }

  private async toItsEnd(job: CloudJob): Promise<Marker> {
    const machine = () => this.machine(job);
    let asked = false; // whether the machine was asked to end it
    const halt = () => { this.retryStops(); if (!asked && this.get(job.id)?.stopping) throw new Halted(); }; // an owed stop is tried here too: looks may fail for hours
    let state: Marker | undefined;
    try {
      halt();
      // After a restart the machine may have gone on without us: look before anything is sent again (one that was only sent: handOver).
      if (job.state === 'running') state = this.word(job, await this.calls.look(machine(), halt));
      // It has run there, so the script is gone from here: the machine is asked, nothing is handed over again.
      state ??= await (job.state === 'running' ? this.calls.ask(machine(), () => [holdMessage(job.id, 5)], (t) => this.word(job, t), { guard: halt }) : handOver(this.way(job)));
    } catch (error) { // whatever ended that, a job that is to stop is not left with its script there or on its way
      if (this.moved(job)) throw new Moved();
      if (error instanceof Closed || error instanceof Moved || !(error instanceof Halted || this.get(job.id)?.stopping)) throw error;
      if (this.stays(this.get(job.id) ?? job)) throw new Halted();
      asked = true;
      state = await this.callOff(machine(), job).catch(ignoreSilence) ?? this.there(job);
    }
    let waits = 0; let sentAt = 0; let before = 0;
    for (let looks = 1; ; looks += 1) {
      if (state.kind === 'end') return state;
      if (state.kind === 'lost') throw new JobOver(state.fields.why === 'asleep' ? 'asleep' : 'lost');
      if (state.kind === 'refused') throw new JobOver(state.fields.why === 'changed' ? 'changed' : 'refused', bytesOf(state.fields.text).toString('utf8'));
      this.retryStops(); let current = this.get(job.id);
      if (!current || !OPEN_JOB.has(current.state)) throw new CloudError('gone', ''); // it ended while we looked (its machine was removed): its row stays as it is
      // Its time counts from here: until it was handed over it may have waited hours for the plan. Found there, it waits for no person.
      if (current.state !== 'running') { if (current.held !== undefined) this.unheld(current); current = { ...current, state: 'running', script: undefined, unsent: undefined, sentAt: this.deps.clock.now(), held: undefined }; this.save(current); }
      if (current.stopping && !asked) {
        asked = true; // a hook that waits lets nothing through: then the job runs to its end, or to its time
        const answer = await this.calls.ask(machine(), () => [cancelMessage(job.id)], (t) => ending(job.id, t)).catch(ignoreSilence);
        if (answer) { state = answer; continue; }
      }
      try {
        const now = this.deps.clock.now();
        if (now > overAt(current)) { state = await this.calls.ask(machine(), () => [holdMessage(job.id, 5)], (t) => ending(job.id, t), { guard: halt }); continue; }
        const seen = this.calls.last(job.machine); const active = seen?.activeAt ?? 0;
        // Nobody waits there: the turn is over and something happened since we asked, or our question never arrived.
        if (seen?.turnOver && (waits === 0 || active > before || (waits === 1 && now - sentAt > ANSWER_MS))) {
          try { // once a round: while it cannot be sent, the looks go on and see the end
            await this.calls.send(machine(), waits === 0 ? waitMessage(job.id) : holdMessage(job.id, HOLD_SECONDS), { guard: halt });
            waits += 1; sentAt = this.deps.clock.now(); before = active; looks = 1;
          } catch (error) { if (!noWay(error)) throw error; }
          halt(); // a stop during that call found no pause to cut
        }
        const pause = looks;
        await this.calls.nap(job.machine, () => this.line.lookIn(job.machine, pause, this.open()));
        state = this.word(job, await this.calls.look(machine(), halt)) ?? state;
      } catch (error) { if (!(error instanceof Halted)) throw error; } // the next round asks the machine to end it
    }
  }

  private way(job: CloudJob): Way {
    const row = () => this.get(job.id) ?? job;
    // Another machine may have taken it while this one was not usable, and may even run it by now.
    const may = () => { this.retryStops(); const now = this.get(job.id); if (this.moved(job)) throw new Moved(); if (!now || !OPEN_JOB.has(now.state) || now.stopping || this.owed.has(now)) throw new Halted(); if (now.state === 'queued' && !this.line.holds(now, job.machine)) throw new Moved(); };
    return { calls: this.calls, files: this.deps.files, clock: this.deps.clock, job: row, save: (more) => { this.save({ ...row(), ...more }); }, machine: () => this.machine(job), may, lookIn: (looks) => this.line.lookIn(job.machine, looks, this.open()) };
  }

  /** Stopped before the machine answered for its script. One whose script never went out needs nothing. Any other may run there
   *  or still be on its way: the cancel ends it, or takes its place there so that a late script starts nothing (runner.mjs). */
  private callOff(machine: CloudMachine, job: CloudJob): Promise<Marker> {
    const now = this.get(job.id);
    if (!now || now.unsent || (now.state !== 'sent' && now.state !== 'running')) throw new JobOver('not_sent');
    return this.calls.ask(machine, () => [cancelMessage(job.id)], (t) => ending(job.id, t));
  }

  /** The last word on a job. A cancel may be out as soon as it is to stop, also while its stop cannot be kept yet. */
  private word(job: CloudJob, seen: Transcript): Marker | undefined { const now = this.get(job.id) ?? job; return answerFor(job.id, seen, now.stopping || this.owed.has(now)); }

  /** The cancel was not answered, or refused. A hook that waits lets none through, so what is known to run there is watched to its end
   *  like any other job: let go now, the next one would be sent into that wait. */
  private there(job: CloudJob): Marker {
    const seen = this.calls.last(job.machine); const last = seen && this.word(job, seen);
    if (!last && this.get(job.id)?.state !== 'running') throw new Silent();
    return last ?? { kind: 'running', at: this.deps.clock.now(), fields: {} };
  }

  /** Asks this job's machine as it stands now; one started anew meanwhile no longer has the job's files. Once it is to stop nobody waits for them. */
  private asks(job: CloudJob): Ask {
    const machine = this.machine(job); const guard = () => { if (this.get(job.id)?.stopping) throw new Halted(); };
    return (texts, answer) => this.calls.ask(machine, texts, answer, { guard });
  }

  /** The job's machine as it stands now. Started anew it knows nothing of the job, so it is neither asked nor handed anything. */
  private machine(job: CloudJob): CloudMachine {
    const machine = this.deps.machines.get(job.machine); const now = this.get(job.id) ?? job;
    if (!machine) throw new CloudError('gone', '');
    if (now.machine === job.machine && replaced(now, machine, now.after === undefined ? undefined : this.get(now.after))) throw new JobOver(now.stopping ? 'not_stopped' : 'lost');
    return machine;
  }

  // ---- the row

  private finish(job: CloudJob, end: Partial<CloudJob> & Pick<CloudJob, 'state'>): void {
    if (this.closed) return; // nothing is kept any more: told now, it would be told again after the start
    const current = this.get(job.id);
    if (!current || !OPEN_JOB.has(current.state)) return; // ended meanwhile (its machine was removed)
    const { script: _script, stopping, unsent: _unsent, ...row } = current;
    // "Stopped" only when it never began there or the machine told its end. Whoever had to hear of the stop did (`notice`).
    const ended: CloudJob = { ...row, ...end, endedAt: this.deps.clock.now(), ...(stopping && end.why !== 'not_stopped' ? { state: 'stopped' } : {}), ...(stopping || end.state === 'stopped' ? { told: true } : {}) };
    this.save(ended);
    this.unfile(job);
    if (!ended.told) this.tell(ended);
    try { for (const old of this.list().filter((one) => one.told && !one.notice).slice(0, -KEEP_JOBS)) this.deps.kv.delete(NS, old.id); }
    catch (error) { this.deps.log.warn('old cloud jobs not removed', { error: String(error) }); } // the next end removes them
  }

  private unfile(job: CloudJob): void { void this.deps.files.drop(job.id).catch((error) => this.deps.log.warn('cloud job files not removed', { error: String(error) })); }

  /** The wake first, then the mark that it is stored: a crash in between tells it twice, never not at all. */
  private tell(job: CloudJob): void {
    if (this.closed) return;
    try { this.deps.wake(job); this.save({ ...job, told: true }); } catch (error) { this.deps.log.warn('cloud job wake failed', { error: String(error) }); }
  }

  private save(job: CloudJob): void {
    if (this.closed) return;
    try { this.deps.kv.set(NS, job.id, job, this.deps.clock.now()); } catch (error) { throw new Unkept(error instanceof Error ? error.message : String(error), { cause: error }); }
    this.changed(job.machine);
  }
  /** Whoever shows or plans by the jobs looks again. The row is kept by then, so what fails there undoes nothing. */
  private changed(machine: string): void {
    try { this.deps.changed(machine); } catch (error) { this.deps.log.warn('cloud jobs change not passed on', { error: String(error) }); }
  }
}
