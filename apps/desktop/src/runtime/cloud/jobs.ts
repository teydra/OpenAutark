// 2.1.107: whole jobs for a cloud machine. One job at a time per machine, and one message at a time: what reaches a sleeping
// or busy machine close together arrives there as one text (measured). The way of a job:
//   hand over   its files, then the script; the runner answers "running", or "end" at once when it took less than 20 s
//   keep awake  a machine nobody waits on sleeps after five minutes and takes the job with it. So the model there is asked to
//               run one waiting command (its turn goes on while this PC is off, and a stop still gets through); when that turn
//               ends too early, the message hook itself waits instead
//   the end     only a signed line of the runner (cloud/marker.ts) says how it ended. After the job's time and two minutes the
//               machine is asked once more before the job counts as failed – never by the clock alone
//   results     the named files, piece by piece, each checked by its sha256, into the job's own folder here
// A message without an answer goes a second time; the job's id makes that safe (it runs once). While the plan is signed out or
// used up the jobs stay and nothing is started here; signed out for longer, whoever waits for one hears so (held). A loop runs only while a job is open; its agent is woken once at the end, or the
// part of it that started the job has the end (compose/cloud.ts wake, splits/commands.ts).
// Owns: a job from the call to its one wake (kv cloud.jobs), and when the machine is looked at meanwhile. Never: ends a job on a
// model's text or on the clock alone, keeps a script once the machine has it, runs or reads what came back.

import { againIn, PACE } from '../../shared/flow/again.ts';
import { limitUntil, OPEN_JOB, type CloudFile, type CloudJob, type CloudMachine, type JobWhy } from '../../shared/model/cloud-machine.ts';
import type { Logger } from '../contracts.ts';
import type { KvRepo } from '../store/kv.ts';
import { about, answerFor, ending, plain } from './answers.ts';
import { CloudError, type MachineChannel } from './channel.ts';
import type { Transcript } from './claude/transcript.ts';
import type { CloudClock, CloudMachines } from './machines.ts';
import { bytesOf, type Marker } from './marker.ts';
import { cancelMessage, getMessage, holdMessage, PIECE_OUT, putMessages, runMessage, sha256, waitMessage } from './messages.ts';
import { OwedStop } from './owed-stop.ts';

/** The files of jobs on this PC (cloud/files.ts). */
export interface JobFiles {
  /** A copy of what goes along, made when the job was given: what was checked is what is sent. */
  kept(job: string, name: string): Promise<Buffer>;
  drop(job: string): Promise<void>;
  /** Writes a result below the job's own folder and answers with its path. */
  save(job: string, name: string, bytes: Buffer): Promise<string>;
}

export interface JobDeps {
  kv: Pick<KvRepo, 'get' | 'set' | 'delete' | 'list'>;
  channel: MachineChannel;
  machines: Pick<CloudMachines, 'get' | 'seen' | 'fault'>;
  files: JobFiles;
  /** Stores the wake of the job's agent, or gives the end to the part that started it; the job is handled once this returned. */
  wake(job: CloudJob): void;
  /** Somebody else stopped a job, for this reason, and who started it hears so: a part, which may wait for it, or after
   *  "Stop all" the agent. Handled once this returned; till then the job keeps the reason and is told of after a restart. */
  stopped?(job: CloudJob, why: string): void;
  /** Its end cannot come before the person signs the plan in again: its agent, or the part that started it, hears so once and
   *  waits no longer. The job stays, and its end is told as ever. */
  held?(job: CloudJob): void;
  /** It is to stop, so what `held` told its agent, that its end still comes, no longer holds. */
  unheld?(job: CloudJob): void;
  /** Whether this job's end brings its agent back; what a finished part left running wakes nobody. */
  comesBack?(job: CloudJob): boolean;
  changed(machine: string): void;
  /** What a job printed as it may be kept and shown here: keys masked, invisible characters out. */
  clean(text: string): string;
  clock: CloudClock;
  log: Pick<Logger, 'warn'>;
}

const NS = 'cloud.jobs';
/** Between two looks at a working machine; between looks for the answer to a message; how long an answer may take. */
const JOB_PACE = { first: 10_000, max: 120_000 };
const ANSWER_PACE = { first: 3_000, max: 20_000 };
const ANSWER_MS = 150_000;
const LATE_MS = 2 * 60_000;
/** A hook may wait 7,200 s (job-bundle.ts); it ends before that by itself. */
const HOLD_SECONDS = 7_000;
/** One message is at most this long (measured: 7.4 MB goes through). */
const MESSAGE_CHARS = 7_300_000;
const OFFLINE_TRIES = 6;
export const RESULT_BYTES = 5 * 1024 * 1024;
const KEEP_JOBS = 20;
const NEVER = 24 * 60 * 60_000;
/** Signed out for this long, only a person brings the machine back: whoever waits for a job there hears of it. */
export const HELD_MS = 10 * 60_000;

/** The app closes, or the machine is gone from here: the loop ends without a word. */
class Closed extends Error {}
/** The machine left a message unanswered, twice. */
class Silent extends Error {}
/** The job was stopped before this message to the machine went out. */
class Halted extends Error {}

export class CloudJobs {
  private readonly deps: JobDeps;
  private readonly loops = new Map<string, Promise<void>>();
  private readonly naps = new Map<string, AbortController>();
  /** The last look at a machine whose loop runs. */
  private readonly last = new Map<string, Transcript>();
  private closed = false;
  private readonly owed = new OwedStop({ open: () => (this.closed ? [] : this.open()), halt: (job, why) => { this.halt(job, why); }, log: () => this.deps.log });
  constructor(deps: JobDeps) { this.deps = deps; }

  list(): CloudJob[] { return this.deps.kv.list<CloudJob>(NS).map((row) => row.value).sort((a, b) => a.at - b.at); }
  get(id: string): CloudJob | undefined { return this.deps.kv.get<CloudJob>(NS, id); }
  open(): CloudJob[] { return this.list().filter((job) => OPEN_JOB.has(job.state)); }

  add(job: CloudJob): void { this.save(job); this.owed.given(job.id); this.go(job.machine); }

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
  stopAll(why: string): void { this.owed.all(why); }
  /** That stop came while this job's files were read; it is told like the others. Its first row is an ended one: after a queued one, a crash would run it. */
  addStopped(job: CloudJob, why: string): void { this.save({ ...job, script: undefined, state: 'stopped', told: true, notice: why }); this.unfile(job); this.say(job.id); }
  private unheld(job: CloudJob): void { try { this.deps.unheld?.(job); } catch (error) { this.deps.log.warn('cloud job wait not taken back', { error: String(error) }); } }
  private say(id: string): void {
    const job = this.get(id);
    if (!job?.notice || this.closed) return;
    try { this.deps.stopped?.(job, job.notice); } catch (error) { this.deps.log.warn('cloud job stop not told', { error: String(error) }); return; }
    this.save({ ...(this.get(id) ?? job), notice: undefined });
  }

  /** Whether a job will still wake this agent on that task (the task's turn-end check). One that waits for a person's sign-in
   *  does not: the task is reminded like any other. */
  openFor(agentId: string, taskId: string): boolean { return this.open().some((job) => job.agentId === agentId && job.taskId === taskId && !job.stopping && !this.isHeld(job) && (this.deps.comesBack?.(job) ?? true)); }
  private isHeld(job: CloudJob): boolean { const machine = this.deps.machines.get(job.machine); return machine?.state === 'signed_out' && job.held === machine.since; }

  /** The person stopped the task, or it was dropped: its jobs end and wake nobody; a part that waits for one reads `why`.
   *  `drop`: the drop it stands under; a job given after that one goes on. */
  stopOf(taskId: string, why?: string, drop?: number): void { for (const job of this.open()) if (job.taskId === taskId && (drop === undefined || job.drop !== drop)) this.stop(job.id, why); }

  /** The person removed the machine: its open jobs have no place any more. */
  drop(machine: string): void {
    for (const job of this.open()) if (job.machine === machine) this.finish(job, { state: 'failed', why: job.stopping ? 'not_stopped' : 'gone' });
    this.poke(machine);
  }

  /** The machine's state changed (signed in again, checked): a loop that waits for that goes on. */
  poke(machine: string): void { this.naps.get(machine)?.abort(); }

  /** After a start of Autark: open jobs are looked after again, and an end or a stop nobody was told of is told once. */
  recover(): void {
    for (const job of this.list()) {
      if (job.stopping || job.state === 'stopped') this.unheld(job); // Autark may have ended right after it kept the stop
      if (job.notice) this.say(job.id); else if (!OPEN_JOB.has(job.state) && !job.told) this.tell(job);
    }
    for (const machine of new Set(this.open().map((job) => job.machine))) this.go(machine);
  }

  close(): void { this.closed = true; for (const nap of this.naps.values()) nap.abort(); }

  /** Settles once no job is open (tests, and a proof that waits for the end). */
  async idle(): Promise<void> { while (this.loops.size) await Promise.allSettled(this.loops.values()); }

  /** A part of what an ended job printed. The machine wakes for it. */
  async output(job: CloudJob, from: number, bytes: number): Promise<{ text: string; from: number; size: number }> {
    if (this.loops.has(job.machine)) throw new CloudError('other', 'The machine works on a job; its other outputs can be read after that.');
    const machine = this.machine(job);
    let found: { text: string; from: number; size: number } | undefined;
    await this.alone(job.machine, async () => {
      const data = await this.pieces(machine, job, undefined, from, bytes);
      found = { text: this.deps.clean(data.bytes.toString('utf8')), from, size: data.size };
    }).catch((error) => { this.go(job.machine); throw error; }); // a job given meanwhile waits for this look, not for its success
    if (!found) throw new CloudError('other', 'The machine did not answer.');
    return found;
  }

  // ---- one machine's loop

  private go(machine: string): void {
    if (this.closed || this.loops.has(machine)) return;
    void this.alone(machine, async () => {
      for (let job = this.next(machine); job; job = this.next(machine)) await (job.state === 'queued' && this.owed.has(job) ? this.nap(machine, this.owed.pause(JOB_PACE)) : this.one(job));
    }).catch((error) => { if (!(error instanceof Closed)) this.deps.log.warn('cloud jobs stopped', { error: String(error) }); });
  }

  /** One thing at a time per machine; what was added meanwhile starts after it. */
  private alone(machine: string, work: () => Promise<void>): Promise<void> {
    const over = () => { this.loops.delete(machine); this.last.delete(machine); };
    const run = work().then(() => { over(); if (this.next(machine)) this.go(machine); }, (error) => { over(); throw error; });
    this.loops.set(machine, run);
    return run;
  }
  private next(machine: string): CloudJob | undefined {
    if (this.closed) return undefined;
    this.owed.retry();
    const open = this.open().filter((job) => job.machine === machine);
    return open.find((job) => job.state !== 'queued') ?? open[0];
  }

  private async one(job: CloudJob): Promise<void> {
    try {
      const end = await this.toItsEnd(job); this.owed.retry();
      const results = this.get(job.id)?.stopping ? [] : await this.results(job, end);
      const why = end.fields.why;
      this.finish(job, {
        state: why === 'cancelled' ? 'stopped' : why === 'exit' && end.fields.exit === '0' ? 'done' : 'failed',
        exit: Number(end.fields.exit), ms: Number(end.fields.ms), out: Number(end.fields.out), tail: this.deps.clean(bytesOf(end.fields.tail).toString('utf8')), results,
        ...(why === 'timeout' ? { why: 'timeout' } : end.fields.exit !== '0' ? { why: 'exit' } : {}),
      });
    } catch (error) {
      if (error instanceof Closed || this.closed) throw new Closed();
      const now = this.get(job.id); const ran = now?.state === 'running';
      const [why, detail]: [JobWhy, string?] = error instanceof JobOver ? [error.why, error.detail]
        : now?.stopping ? ['not_stopped'] // no word of its end came: it may run on there
          : error instanceof Silent ? [ran ? 'no_result' : 'no_answer']
            : [error instanceof CloudError && error.fault === 'gone' ? 'gone' : ran ? 'no_result' : 'not_sent', error instanceof Error ? error.message : String(error)];
      this.finish(job, { state: 'failed', why, ...(detail ? { detail } : {}) });
    }
  }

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
      if (error instanceof Closed || !(error instanceof Halted || this.get(job.id)?.stopping)) throw error;
      state = await this.callOff(machine(), job);
    }
    let waits = 0; let sentAt = 0; let before = 0; let stopped = false;
    for (let looks = 1; ; looks += 1) {
      if (state.kind === 'end') return state;
      if (state.kind === 'lost') throw new JobOver(state.fields.why === 'asleep' ? 'asleep' : 'lost');
      if (state.kind === 'refused') throw new JobOver(state.fields.why === 'changed' ? 'changed' : 'refused', bytesOf(state.fields.text).toString('utf8'));
      this.owed.retry(); const now = this.deps.clock.now(); let current = this.get(job.id) ?? job;
      // Its time counts from here: until it was handed over it may have waited hours for the plan.
      if (current.state !== 'running') { current = { ...current, state: 'running', script: undefined, sentAt: now }; this.save(current); }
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
      }
      await this.nap(job.machine, againIn(looks, JOB_PACE));
      state = answerFor(job.id, await this.look(machine())) ?? state;
    }
  }
  /** The files and the script, in as few messages as they fit in; each is answered before the next goes. Halted once the job
   *  is stopped: it may be while its files are read, while a call waits for the plan, or between two tries. */
  private async handOver(machine: CloudMachine, job: CloudJob): Promise<Marker> {
    const may = () => { const now = this.get(job.id); if (!now || !OPEN_JOB.has(now.state) || now.stopping || this.owed.has(now)) throw new Halted(); };
    const files = await Promise.all(job.files.map(async ({ name }) => ({ name, bytes: await this.deps.files.kept(job.id, name) })));
    may();
    const run = runMessage(job.id, job.script ?? '', { minutes: job.minutes, files: files.map(({ name, bytes }) => ({ name, sha256: sha256(bytes) })), results: job.results.map(({ name }) => name) });
    const messages = [''];
    for (const block of [...putMessages(job.id, files), run]) {
      const last = messages.length - 1;
      if (messages[last] && messages[last].length + block.length > MESSAGE_CHARS) messages.push(block); else messages[last] += `${messages[last] ? '\n' : ''}${block}`;
    }
    this.save({ ...(this.get(job.id) ?? job), state: 'sent', sentAt: this.deps.clock.now() }); // before the send: a crash in between looks first
    let want = 0;
    for (const message of messages.slice(0, -1)) {
      want += message.split('<autark-job ').length - 1;
      const refused = await this.ask(machine, () => [message], (t) => {
        const own = about(job.id, t); const stored = new Set(own.filter((m) => m.kind === 'stored').map((m) => `${m.fields.file} ${m.fields.from}`));
        return own.find((m) => m.kind === 'refused') ?? (stored.size >= want ? null : undefined);
      }, may);
      if (refused) return refused;
    }
    return this.ask(machine, () => [messages[messages.length - 1]], (t) => answerFor(job.id, t), may);
  }

  /** Stopped before the machine answered for its script. One that was never handed over needs nothing. Any other may run there
   *  or still be on its way: the cancel ends it, or takes its place there so that a late script starts nothing (runner.mjs). */
  private callOff(machine: CloudMachine, job: CloudJob): Promise<Marker> {
    const state = this.get(job.id)?.state;
    if (state !== 'sent' && state !== 'running') throw new JobOver('not_sent');
    return this.ask(machine, () => [cancelMessage(job.id)], (t) => ending(job.id, t));
  }

  /** The named files a job left behind. One that is missing, too large or changed on the way says so and holds up nothing. */
  private async results(job: CloudJob, end: Marker): Promise<CloudFile[]> {
    const left = new Map((end.fields.files === '-' ? '' : end.fields.files ?? '').split(',').filter(Boolean).map((entry) => { const [name, bytes, hash] = entry.split(':'); return [plain(name), { bytes: Number(bytes), hash }]; }));
    const out: CloudFile[] = []; let room = RESULT_BYTES;
    for (const { name } of job.results) {
      const file = left.get(name);
      if (!file || file.bytes < 0) { out.push({ name, problem: 'the job left no such file' }); continue; }
      if (file.bytes > room) { out.push({ name, bytes: file.bytes, problem: `too large: ${RESULT_BYTES / 1024 / 1024} MB of files come back per job` }); continue; }
      room -= file.bytes;
      try {
        const { bytes } = file.bytes ? await this.pieces(this.machine(job), job, name, 0, file.bytes) : { bytes: Buffer.alloc(0) };
        if (sha256(bytes) !== file.hash) throw new Error('it arrived changed');
        out.push({ name, bytes: bytes.length, path: await this.deps.files.save(job.id, name, bytes) });
      } catch (error) {
        if (error instanceof Closed || this.closed) throw new Closed();
        out.push({ name, bytes: file.bytes, problem: error instanceof Silent ? 'the machine did not send it' : error instanceof Error ? error.message : String(error) });
      }
    }
    return out;
  }

  /** Bytes of a result file or (without a name) of the output. The first piece goes alone: it wakes the machine. */
  private async pieces(machine: CloudMachine, job: CloudJob, name: string | undefined, from: number, length: number): Promise<{ bytes: Buffer; size: number }> {
    const got = new Map<number, Buffer>(); let size = 0; let missing = false;
    const key = name === undefined ? '-' : encodeURIComponent(name);
    const wanted = (): number[] => { const all: number[] = []; for (let at = from; at < from + length && (!size || at < size); at += PIECE_OUT) if (!got.has(at)) all.push(at); return all; };
    const read = (t: Transcript) => {
      for (const { kind, fields } of about(job.id, t)) {
        if (fields.file !== key) continue;
        if (kind === 'missing') missing = true;
        if (kind === 'piece') { got.set(Number(fields.from), bytesOf(fields.data)); size = Number(fields.size); }
      }
    };
    const message = (at: number) => getMessage(job.id, at, Math.min(PIECE_OUT, from + length - at), name);
    await this.ask(machine, () => [message(from)], (t) => { read(t); return missing || got.has(from) || undefined; });
    if (missing) throw new Error('it is no longer on the machine');
    for (let left = wanted().length; left;) {
      await this.ask(machine, () => wanted().map(message), (t) => { read(t); return wanted().length ? undefined : true; }).catch(ignoreSilence);
      if (wanted().length === left) throw new Silent();
      left = wanted().length;
    }
    return { bytes: Buffer.concat([...got].sort(([a], [b]) => a - b).map(([, bytes]) => bytes)), size };
  }

  // ---- one message, one look

  /** Sends and looks until `answer` finds something (null counts as found). No answer: once more, then Silent. `may` throws
   *  when nothing may be sent any more; it is asked right before every try and after every look that found nothing. */
  private async ask<T>(machine: CloudMachine, texts: () => string[], answer: (transcript: Transcript) => T | undefined, may?: () => void): Promise<T> {
    for (let tries = 0; tries < 2; tries += 1) {
      for (const text of texts()) await this.through(machine, (m) => this.deps.channel.send(m, text), may);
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
    const transcript = await this.through(machine, (m) => this.deps.channel.look(m));
    this.deps.machines.seen(machine, transcript);
    this.last.set(machine.id, transcript);
    return transcript;
  }

  /** One call, again while there is no way through; while the machine starts, or the plan is signed out or used up, it waits without calling. */
  private async through<T>(machine: CloudMachine, call: (machine: CloudMachine) => Promise<T>, may?: () => void): Promise<T> {
    for (let tries = 1; ;) {
      if (this.closed) throw new Closed();
      may?.();
      const current = this.deps.machines.get(machine.id);
      if (!current || current.key !== machine.key) throw new CloudError('gone', '');
      if (current.state === 'signed_out' || current.state === 'starting') { await this.nap(machine.id, this.untilHeld(current)); continue; }
      const free = limitUntil(current) - this.deps.clock.now();
      if (current.state === 'limit' && free > 0) { await this.nap(machine.id, Math.min(free, NEVER)); continue; }
      try { return await call(current); } catch (error) {
        if (this.closed) throw new Closed();
        const fault = error instanceof CloudError ? error.fault : 'other';
        if (fault === 'signed_out' || fault === 'limit') { this.deps.machines.fault(current, error); continue; }
        if (fault === 'gone' || (tries >= OFFLINE_TRIES && this.deps.clock.now() > this.patience(machine.id))) { this.deps.machines.fault(current, error); throw error; }
        await this.nap(machine.id, againIn(tries, PACE.send));
        tries += 1;
      }
    }
  }

  /** How long to wait for a machine only somebody else brings back. Signed out for HELD_MS, its open jobs say so, once per sign-out. */
  private untilHeld(machine: CloudMachine): number {
    if (machine.state !== 'signed_out') return NEVER;
    const left = machine.since + HELD_MS - this.deps.clock.now();
    if (left > 0) return left;
    for (const job of this.open()) {
      if (job.machine !== machine.id || job.stopping || job.held === machine.since) continue;
      try { this.deps.held?.(job); this.save({ ...(this.get(job.id) ?? job), held: machine.since }); } catch (error) { this.deps.log.warn('cloud job wait not told', { error: String(error) }); }
    }
    return NEVER;
  }

  /** A job that runs there goes on without this PC's internet, and so may one that is to stop: until its time is over no failed call ends it. */
  private patience(machine: string): number {
    const job = this.open().find((one) => one.machine === machine && (one.state === 'running' || one.stopping));
    return job ? overAt(job) : 0;
  }

  private async nap(machine: string, ms: number): Promise<void> {
    if (this.closed) throw new Closed();
    const nap = new AbortController();
    this.naps.set(machine, nap);
    try { await this.deps.clock.sleep(ms, nap.signal); } catch { /* poked */ } finally { this.naps.delete(machine); }
    if (this.closed) throw new Closed();
  }

  private machine(job: CloudJob): CloudMachine {
    const machine = this.deps.machines.get(job.machine);
    if (!machine) throw new CloudError('gone', '');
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

class JobOver extends Error {
  readonly why: JobWhy; readonly detail?: string;
  constructor(why: JobWhy, detail?: string) { super(why); this.why = why; this.detail = detail; }
}

/** From when on a job without a word counts as late. */
const overAt = (job: CloudJob): number => (job.sentAt ?? job.at) + job.minutes * 60_000 + LATE_MS;
const ignoreSilence = (error: unknown): undefined => { if (!(error instanceof Silent)) throw error; return undefined; };
