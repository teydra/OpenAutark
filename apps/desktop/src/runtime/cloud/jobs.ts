// 2.1.107: whole jobs for the cloud machines. One job at a time per machine (cloud/line.ts says which), and one message at a time: what reaches a sleeping
// or busy machine close together arrives there as one text (measured). The way of a job:
//   hand over   its files, then the script; the runner answers "running", or "end" at once when it took less than 20 s
//   keep awake  a machine nobody waits on sleeps after five minutes and takes the job with it. So the model there is asked to
//               run one waiting command (its turn goes on while this PC is off, and a stop still gets through); when that turn
//               ends too early, the message hook itself waits instead
//   the end     only a signed line of the runner (cloud/marker.ts) says how it ended. After the job's time and two minutes the
//               machine is asked once more before the job counts as failed – never by the clock alone
//   results     the named files, piece by piece, each checked by its sha256, into the job's own folder here
// A message without an answer goes a second time; the job's id makes that safe (it runs once). While the plan is signed out or
// used up the jobs stay and nothing is started here; while it is switched off none is handed over, and one whose script went out is
// looked after as before. If that lasts, whoever waits for one hears so (cloud/held.ts). One that went out keeps its time without internet
// too. A loop runs only while a job is open; its agent is woken once at the end, or the part that started it has the end (compose/cloud.ts wake).
// Owns: a job from the call to its one wake (kv cloud.jobs), and when the machine is looked at meanwhile. Never: ends a job on a
// model's text or on the clock alone, keeps a script once the machine has it, runs or reads what came back.

import { againIn, PACE } from '../../shared/flow/again.ts';
import { hasSession, limitUntil, OPEN_JOB, replaced, type CloudJob, type CloudMachine, type JobWhy } from '../../shared/model/cloud-machine.ts';
import { whyText } from '../../shared/text/cloud-text.ts';
import type { Logger } from '../contracts.ts';
import type { KvRepo } from '../store/kv.ts';
import { about, answerFor, ending } from './answers.ts';
import { piecesOf, resultsOf, type Ask } from './bring-back.ts';
import { CloudError, type MachineChannel } from './channel.ts';
import type { Transcript } from './claude/transcript.ts';
import { NEVER, Standstill } from './held.ts';
import { CloudLine, type LineDeps } from './line.ts';
import type { CloudClock, CloudMachines } from './machines.ts';
import type { JobFiles } from './files.ts';
import { Naps } from './naps.ts';
import { Closed, Halted, ignoreSilence, JobOver, Moved, Silent, SwitchedOff } from './job-faults.ts';
import { bytesOf, type Marker } from './marker.ts';
import { cancelMessage, holdMessage, inMessages, putMessages, runMessage, sha256, waitMessage } from './messages.ts';

export interface JobDeps {
  kv: Pick<KvRepo, 'get' | 'set' | 'delete' | 'list'>;
  channel: MachineChannel;
  machines: Pick<CloudMachines, 'get' | 'seen' | 'fault'> & LineDeps['machines'];
  files: JobFiles;
  /** Stores the wake of the job's agent, or gives the end to the part that started it; the job is handled once this returned. */
  wake(job: CloudJob): void;
  /** Somebody else stopped a job, for this reason, and who started it hears so: a part, which may wait for it, or after
   *  "Stop all" the agent. Handled once this returned; till then the job keeps the reason and is told of after a restart. */
  stopped?(job: CloudJob, why: string): void;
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
/** Between looks for the answer to a message (at a machine at work: line.ts lookIn); how long an answer may take. */
const ANSWER_PACE = { first: 3_000, max: 20_000 };
const ANSWER_MS = 150_000;
const LATE_MS = 2 * 60_000;
/** A hook may wait 7,200 s (job-bundle.ts); it ends before that by itself. */
const HOLD_SECONDS = 7_000;
const OFFLINE_TRIES = 6;
const KEEP_JOBS = 20;

export class CloudJobs {
  readonly line: CloudLine;
  private readonly deps: JobDeps;
  private readonly loops = new Map<string, Promise<void>>();
  private readonly naps: Naps;
  private readonly still: Standstill;
  /** The last look at a machine whose loop runs. */
  private readonly last = new Map<string, Transcript>();
  private closed = false;
  constructor(deps: JobDeps) {
    this.deps = deps; this.line = new CloudLine(deps); this.naps = new Naps(deps.clock);
    const tell = (job: CloudJob, machine: CloudMachine, since: number) => { deps.held?.(job, machine); this.save({ ...(this.get(job.id) ?? job), machine: machine.id, held: since }); };
    const goesOn = (job: CloudJob) => { this.unheld(job); this.save({ ...(this.get(job.id) ?? job), held: undefined }); };
    this.still = new Standstill({ machines: deps.machines, line: this.line, open: () => this.open(), tell, goesOn, clock: deps.clock, log: deps.log });
  }

  list(): CloudJob[] { return this.deps.kv.list<CloudJob>(NS).map((row) => row.value).sort((a, b) => a.at - b.at); }
  get(id: string): CloudJob | undefined { return this.deps.kv.get<CloudJob>(NS, id); }
  open(): CloudJob[] { return this.list().filter((job) => OPEN_JOB.has(job.state)); }

  add(job: CloudJob): void { this.save({ ...job, at: Math.max(job.at, (this.list().at(-1)?.at ?? 0) + 1) }); this.spread(); } // the end of the line, also behind one of the same millisecond

  /** What stands of the further machine asked for with a job; without `further` nothing is left to tell. */
  expects(id: string, further?: CloudJob['further']): void { const job = this.get(id); if (job) this.save({ ...job, further }); }

  /** Every free machine takes its next job, also one that became usable; one at work is looked at sooner when a job waits for it. */
  spread(): void {
    if (this.closed) return;
    for (const { id } of this.deps.machines.list()) this.go(id);
    this.naps.replan(); this.still.watch();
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
   *  that still works is stopped with it, and what stood there for it goes then (splits/commands.ts drop). */
  stopAll(why: string): void { for (const job of this.open()) if (!job.stopping) this.halt(job, why); }
  /** That stop came while this job's files were read; it is told like the others. Its first row is an ended one: after a queued one, a crash would run it. */
  addStopped(job: CloudJob, why: string): void { this.save({ ...job, script: undefined, state: 'stopped', told: true, notice: why }); this.unfile(job); this.say(job.id); }
  private unheld(job: CloudJob): void { try { this.deps.unheld?.(job); } catch (error) { this.deps.log.warn('cloud job wait not taken back', { error: String(error) }); } }
  private say(id: string): void {
    const job = this.get(id);
    if (!job?.notice || this.closed) return;
    try { this.deps.stopped?.(job, job.notice); } catch (error) { this.deps.log.warn('cloud job stop not told', { error: String(error) }); return; }
    this.save({ ...(this.get(id) ?? job), notice: undefined });
  }

  /** Whether a job will still wake this agent on that task (the task's turn-end check). One that waits for a person, who
   *  signs the plan in or switches it on, does not: the task is reminded like any other. */
  openFor(agentId: string, taskId: string): boolean { return this.open().some((job) => job.agentId === agentId && job.taskId === taskId && !job.stopping && !this.still.holds(job) && (this.deps.comesBack?.(job) ?? true)); }

  /** The person stopped the task, or it was dropped: its jobs end and wake nobody; a part that waits for one reads `why`.
   *  `drop`: the drop it stands under; a job given after that one goes on. */
  stopOf(taskId: string, why?: string, drop?: number): void { for (const job of this.open()) if (job.taskId === taskId && (drop === undefined || job.drop !== drop)) this.stop(job.id, why); }

  /** The person removed the machine: its open jobs have no place any more. The line goes on while there is another one. */
  drop(machine: string): void {
    for (const job of this.open()) if (this.line.endsWith(job, machine)) this.finish(job, { state: 'failed', why: job.stopping ? 'not_stopped' : 'gone' });
    this.poke(machine);
  }

  /** A loop that waits for its machine looks again. */
  poke(machine: string): void { this.naps.poke(machine); }

  /** After a start of Autark: open jobs are looked after again, and an end or a stop nobody was told of is told once. */
  recover(): void {
    for (const job of this.list()) {
      if (job.stopping || job.state === 'stopped') this.unheld(job); // Autark may have ended right after it kept the stop
      if (job.notice) this.say(job.id); else if (!OPEN_JOB.has(job.state) && !job.told) this.tell(job);
    }
    for (const machine of new Set(this.open().map((job) => job.machine))) if (!this.deps.machines.get(machine)) this.drop(machine);
    this.spread();
  }

  close(): void { this.closed = true; this.naps.end(); this.still.end(); }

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
    void this.alone(machine, async () => {
      for (let job = this.next(machine); job; job = this.next(machine)) await this.one(job);
    }).catch((error) => { if (!(error instanceof Closed)) this.deps.log.warn('cloud jobs stopped', { error: String(error) }); });
  }

  /** One thing at a time per machine; what was added meanwhile starts after it. */
  private alone(machine: string, work: () => Promise<void>): Promise<void> {
    const over = () => { this.loops.delete(machine); this.last.delete(machine); };
    this.loops.set(machine, Promise.resolve()); // from its first step on: that one may change a machine, which asks for loops
    const run = work().then(() => { over(); this.go(machine); }, (error) => { over(); throw error; });
    this.loops.set(machine, run);
    return run;
  }
  private next(machine: string): CloudJob | undefined {
    const job = this.closed ? undefined : this.line.next(machine, this.open());
    if (!job || job.machine === machine) return job;
    this.save({ ...job, machine });
    return this.get(job.id);
  }

  private async one(job: CloudJob): Promise<void> {
    try {
      const end = await this.toItsEnd(job);
      const results = this.get(job.id)?.stopping ? [] : await resultsOf({ asks: () => this.asks(job), files: this.deps.files, closed: () => this.closed }, job, end);
      const why = end.fields.why;
      this.finish(job, {
        state: why === 'cancelled' ? 'stopped' : why === 'exit' && end.fields.exit === '0' ? 'done' : 'failed',
        exit: Number(end.fields.exit), ms: Number(end.fields.ms), out: Number(end.fields.out), tail: this.deps.clean(bytesOf(end.fields.tail).toString('utf8')), results,
        ...(why === 'timeout' ? { why: 'timeout' } : end.fields.exit !== '0' ? { why: 'exit' } : {}),
      });
    } catch (error) {
      if (error instanceof Closed || this.closed) throw new Closed();
      if (error instanceof Moved) { this.spread(); return; }
      const now = this.get(job.id); const ran = now?.state === 'running';
      const [why, detail]: [JobWhy, string?] = error instanceof JobOver ? [error.why, error.detail]
        : now?.stopping ? ['not_stopped'] // no word of its end came: it may run on there
          : error instanceof Silent ? [ran ? 'no_result' : 'no_answer']
            : [error instanceof CloudError && error.fault === 'gone' ? 'gone' : ran ? 'no_result' : 'not_sent', error instanceof Error ? error.message : String(error)];
      this.finish(job, { state: 'failed', why, ...(detail ? { detail } : {}) });
    }
  }

  /** Another machine took it while this one held it. */
  private moved(job: CloudJob): boolean { const now = this.get(job.id); return !!now && now.machine !== job.machine; }

  private async toItsEnd(job: CloudJob): Promise<Marker> {
    const machine = () => this.machine(job);
    let state: Marker | undefined;
    try {
      // After a restart the machine may have gone on without us: look before anything is sent again.
      if (job.state !== 'queued') state = answerFor(job.id, await this.look(machine()));
      if (!state && this.get(job.id)?.stopping) throw new Halted();
      // It has run there, so the script is gone from here: the machine is asked, nothing is handed over again.
      state ??= await (job.state === 'running' ? this.ask(machine(), () => [holdMessage(job.id, 5)], (t) => answerFor(job.id, t)) : this.handOver(machine(), job));
    } catch (error) { // whatever ended that, a job that is to stop is not left with its script there or on its way
      if (this.moved(job)) throw new Moved();
      if (error instanceof Closed || error instanceof Moved || !(error instanceof Halted || this.get(job.id)?.stopping)) throw error;
      state = await this.callOff(machine(), job);
    }
    let waits = 0; let sentAt = 0; let before = 0; let stopped = false;
    for (let looks = 1; ; looks += 1) {
      if (state.kind === 'end') return state;
      if (state.kind === 'lost') throw new JobOver(state.fields.why === 'asleep' ? 'asleep' : 'lost');
      if (state.kind === 'refused') throw new JobOver(state.fields.why === 'changed' ? 'changed' : 'refused', bytesOf(state.fields.text).toString('utf8'));
      const now = this.deps.clock.now(); let current = this.get(job.id);
      if (!current || !OPEN_JOB.has(current.state)) throw new CloudError('gone', ''); // it ended while we looked (its machine was removed): its row stays as it is
      // Its time counts from here: until it was handed over it may have waited hours for the plan. Found there, it waits for no person.
      if (current.state !== 'running') { if (current.held !== undefined) this.unheld(current); current = { ...current, state: 'running', script: undefined, sentAt: now, held: undefined }; this.save(current); }
      if (current.stopping && !stopped) {
        stopped = true; // a hook that waits lets nothing through: then the job runs to its end, or to its time
        const answer = await this.ask(machine(), () => [cancelMessage(job.id)], (t) => ending(job.id, t)).catch(ignoreSilence);
        if (answer) { state = answer; continue; }
      }
      if (now > overAt(current)) { state = await this.ask(machine(), () => [holdMessage(job.id, 5)], (t) => ending(job.id, t)); continue; }
      const seen = this.last.get(job.machine); const active = seen?.activeAt ?? 0;
      // Nobody waits there: the turn is over and something happened since we asked, or our question never arrived.
      if (seen?.turnOver && (waits === 0 || active > before || (waits === 1 && now - sentAt > ANSWER_MS))) {
        const text = waits === 0 ? waitMessage(job.id) : holdMessage(job.id, HOLD_SECONDS);
        await this.through(machine(), (m) => this.deps.channel.send(m, text));
        waits += 1; sentAt = this.deps.clock.now(); before = active; looks = 1;
        if (!stopped && this.get(job.id)?.stopping) continue; // a stop during that call found no pause to cut
      }
      const pause = looks;
      await this.nap(job.machine, () => this.line.lookIn(job.machine, pause, this.open()));
      state = answerFor(job.id, await this.look(machine())) ?? state;
    }
  }
  /** The files and the script, in as few messages as they fit in; each is answered before the next goes. Halted once the job
   *  is stopped: it may be while its files are read, while a call waits for the plan, or between two tries. */
  private async handOver(machine: CloudMachine, job: CloudJob): Promise<Marker> {
    // Another machine may have taken it while this one was not usable, and may even run it by now.
    const may = () => { const now = this.get(job.id); if (this.moved(job)) throw new Moved(); if (!now || !OPEN_JOB.has(now.state) || now.stopping) throw new Halted(); if (now.state === 'queued' && !this.line.holds(now, machine.id)) throw new Moved(); };
    // Its time counts from the last send that may have arrived: the plan can be off for longer than that between two of them.
    const sends = () => { this.save({ ...(this.get(job.id) ?? job), sentAt: this.deps.clock.now() }); };
    const again = job.state === 'sent'; // taken up after a restart: nobody knows what went out before
    const hand = async <T>(text: string, answer: (transcript: Transcript) => T | undefined, last = false): Promise<T> => {
      let script = again; // whether the script may be there: before that nothing can run
      const on = () => { may(); if (this.deps.machines.get(job.machine)?.off !== undefined) throw new SwitchedOff(); };
      for (;;) {
        try { return await this.ask(machine, () => [text], answer, on, () => { sends(); script ||= last; }); } catch (error) { if (!(error instanceof SwitchedOff)) throw error; }
        const found = await this.whileOff(job, answer, may, script); if (found !== undefined) return found;
      }
    };
    const found = again && await this.whileOff(job, (t) => answerFor(job.id, t), may, true); if (found) return found;
    const files = await Promise.all(job.files.map(async ({ name }) => ({ name, bytes: await this.deps.files.kept(job.id, name) })));
    // Until its machine is usable nothing is handed over, so that another one can still take it.
    for (let ms: number | undefined = 0; ms !== undefined;) {
      may();
      machine = this.machine(job);
      if (machine.state === 'failed' && !hasSession(machine)) throw new JobOver('not_sent', whyText(machine)); // no session to hand it to, and no other machine is left: whoever gave the job can act
      ms = this.waits(machine, true); if (ms !== undefined) await this.nap(machine.id, ms);
    }
    const run = runMessage(job.id, job.script ?? '', { minutes: job.minutes, files: files.map(({ name, bytes }) => ({ name, sha256: sha256(bytes) })), results: job.results.map(({ name }) => name) });
    const messages = inMessages([...putMessages(job.id, files), run]);
    this.save({ ...(this.get(job.id) ?? job), state: 'sent', sentAt: this.deps.clock.now(), session: machine.session }); // before the send: a crash in between looks first, and only in that session
    let want = 0;
    for (const message of messages.slice(0, -1)) {
      want += message.split('<autark-job ').length - 1;
      const refused = await hand(message, (t) => {
        const own = about(job.id, t); const stored = new Set(own.filter((m) => m.kind === 'stored').map((m) => `${m.fields.file} ${m.fields.from}`));
        return own.find((m) => m.kind === 'refused') ?? (stored.size >= want ? null : undefined);
      });
      if (refused) return refused;
    }
    return hand(messages[messages.length - 1], (t) => answerFor(job.id, t), true);
  }

  /** Hands nothing over while the plan is switched off. But a `script` that went out may run there, and would fall asleep unseen: so the
   *  machine is looked at till the job's time would be over. Undefined: the plan is on, and a look begun after that found nothing. */
  private async whileOff<T>(job: CloudJob, answer: (transcript: Transcript) => T | undefined, may: () => void, script: boolean): Promise<T | undefined> {
    for (let looks = 1, looked = 0; ; looks += 1) {
      may();
      const wait = this.waits(this.machine(job), true); // read anew after every look: a stop or a switch-on during it found no pause to cut
      if (wait === undefined && looks === 1) return undefined;
      const idle = !script || looked > overAt(this.get(job.id) ?? job); // by the last look that got through: a PC that slept meanwhile looks once more
      if (wait !== undefined) await this.nap(job.machine, idle ? wait : Math.min(wait, this.line.lookIn(job.machine, looks, this.open())));
      may();
      const machine = this.machine(job); const on = this.waits(machine, true) === undefined;
      if (this.waits(machine) !== undefined || (idle && !on)) continue;
      try { const found = answer(await this.look(machine)); looked = this.deps.clock.now(); if (found !== undefined) return found; } catch (error) { // a PC without internet ends no job here
        if (on || error instanceof Closed || (error instanceof CloudError && error.fault === 'gone')) throw error;
      }
      if (on) return undefined;
    }
  }

  /** Stopped before the machine answered for its script. One that was never handed over needs nothing. Any other may run there
   *  or still be on its way: the cancel ends it, or takes its place there so that a late script starts nothing (runner.mjs). */
  private callOff(machine: CloudMachine, job: CloudJob): Promise<Marker> {
    const state = this.get(job.id)?.state;
    if (state !== 'sent' && state !== 'running') throw new JobOver('not_sent');
    return this.ask(machine, () => [cancelMessage(job.id)], (t) => ending(job.id, t));
  }

  /** Asks this job's machine as it stands now; one started anew meanwhile no longer has the job's files. */
  private asks(job: CloudJob): Ask { const machine = this.machine(job); return (texts, answer) => this.ask(machine, texts, answer); }

  // ---- one message, one look

  /** Sends and looks until `answer` finds something (null counts as found). No answer: once more, then Silent. `may` throws
   *  when nothing may be sent any more; it is asked right before every try and after every look that found nothing.
   *  `sends` runs right before every send. */
  private async ask<T>(machine: CloudMachine, texts: () => string[], answer: (transcript: Transcript) => T | undefined, may?: () => void, sends?: () => void): Promise<T> {
    for (let tries = 0; tries < 2; tries += 1) {
      for (const text of texts()) await this.through(machine, (m) => { sends?.(); return this.deps.channel.send(m, text); }, may, tries > 0);
      const sent = this.deps.clock.now();
      for (let look = 1; ; look += 1) {
        await this.nap(machine.id, againIn(look, ANSWER_PACE));
        const found = answer(await this.look(machine));
        if (found !== undefined) return found;
        may?.();
        if (this.deps.clock.now() - sent > ANSWER_MS) break; // judged after a look: a PC that slept meanwhile has just looked
      }
    }
    throw new Silent();
  }

  private async look(machine: CloudMachine): Promise<Transcript> {
    const transcript = await this.through(machine, (m) => this.deps.channel.look(m), undefined, true);
    this.deps.machines.seen(machine, transcript);
    this.last.set(machine.id, transcript);
    return transcript;
  }

  /** One call, again while there is no way through; while the machine starts, or the plan is signed out or used up, it waits without calling. `may` as in ask.
   *  `sent`: a message went out before this call, so without a way through that one may have arrived all the same. */
  private async through<T>(machine: CloudMachine, call: (machine: CloudMachine) => Promise<T>, may?: () => void, sent = false): Promise<T> {
    for (let tries = 1; ;) {
      if (this.closed) throw new Closed();
      may?.();
      const current = this.deps.machines.get(machine.id);
      if (!current || current.key !== machine.key) throw new CloudError('gone', '');
      const wait = this.waits(current);
      if (wait !== undefined) { await this.nap(machine.id, wait); continue; }
      try { return await call(current); } catch (error) {
        if (this.closed) throw new Closed();
        const fault = error instanceof CloudError ? error.fault : 'other';
        if (fault === 'signed_out' || fault === 'limit') { this.deps.machines.fault(current, error); continue; }
        if (fault === 'gone' || (tries >= OFFLINE_TRIES && this.deps.clock.now() > this.patience(machine.id, sent))) {
          this.deps.machines.fault(current, error);
          throw fault !== 'gone' && sent && this.open().some((job) => job.machine === machine.id && job.state === 'sent' && !job.stopping) ? new JobOver('unknown', error instanceof Error ? error.message : String(error)) : error;
        }
        await this.nap(machine.id, againIn(tries, PACE.send));
        tries += 1;
      }
    }
  }

  /** How long nothing can be asked of a machine, or handed over to it (`work`); undefined when it can be called now. */
  private waits(machine: CloudMachine, work = false): number | undefined {
    if (machine.state === 'signed_out' || machine.state === 'starting' || (work && machine.off !== undefined)) return this.still.wait(machine);
    const left = limitUntil(machine) - this.deps.clock.now();
    return machine.state === 'limit' && left > 0 ? Math.min(left, NEVER) : undefined;
  }

  /** A job that runs there goes on without this PC's internet, and so may one that is to stop or that went out (`sent`): until its time is over no failed call ends it. */
  private patience(machine: string, sent: boolean): number {
    const job = this.open().find((one) => one.machine === machine && (one.state === 'running' || one.stopping || (sent && one.state === 'sent')));
    return job ? overAt(job) : 0;
  }

  private async nap(machine: string, ms: number | (() => number)): Promise<void> {
    if (this.closed) throw new Closed();
    await this.naps.nap(machine, ms);
    if (this.closed) throw new Closed();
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
    const { script: _script, stopping, ...row } = current;
    // "Stopped" only when it never began there or the machine told its end. Whoever had to hear of the stop did (`notice`).
    const ended: CloudJob = { ...row, ...end, ...(stopping && end.why !== 'not_stopped' ? { state: 'stopped' } : {}), ...(stopping || end.state === 'stopped' ? { told: true } : {}) };
    this.save(ended);
    this.unfile(job);
    if (!ended.told) this.tell(ended);
    for (const old of this.list().filter((one) => one.told && !one.notice).slice(0, -KEEP_JOBS)) this.deps.kv.delete(NS, old.id);
  }

  private unfile(job: CloudJob): void { void this.deps.files.drop(job.id).catch((error) => this.deps.log.warn('cloud job files not removed', { error: String(error) })); }

  /** The wake first, then the mark that it is stored: a crash in between tells it twice, never not at all. */
  private tell(job: CloudJob): void {
    if (this.closed) return;
    try { this.deps.wake(job); this.save({ ...job, told: true }); } catch (error) { this.deps.log.warn('cloud job wake failed', { error: String(error) }); }
  }

  private save(job: CloudJob): void {
    if (this.closed) return;
    this.deps.kv.set(NS, job.id, job, this.deps.clock.now());
    this.deps.changed(job.machine);
  }
}

/** From when on a job without a word counts as late. */
const overAt = (job: CloudJob): number => (job.sentAt ?? job.at) + job.minutes * 60_000 + LATE_MS;
