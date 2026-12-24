// A cloud machine for tests, behaving as the lab measured the real one (CHANNEL-B): the hook answers a job after 20 s at most,
// a machine nobody waits on sleeps after five minutes and its running job is lost, a turn or a waiting hook keeps it awake,
// a message is answered only once the hook before it is done. Time is virtual: a nap moves the clock on.
// Owns: nothing in production.

import { createHash } from 'node:crypto';
import type { CloudJob, CloudMachine } from '../../../src/shared/model/cloud-machine.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { CloudError, type MachineChannel } from '../../../src/runtime/cloud/channel.ts';
import type { Transcript } from '../../../src/runtime/cloud/claude/transcript.ts';
import type { JobFiles } from '../../../src/runtime/cloud/files.ts';
import type { CloudClock } from '../../../src/runtime/cloud/machines.ts';
import type { Marker } from '../../../src/runtime/cloud/marker.ts';

export const T0 = 1_800_000_000_000;
const AWAKE_MS = 5 * 60_000;
const HOUR = 60 * 60_000;
const b64 = (bytes: string | Buffer) => Buffer.from(bytes).toString('base64url') || '-';
export const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

export class FakeClock implements CloudClock {
  at = T0;
  naps = 0;
  /** Runs before each nap ends (a PC that sleeps, a person who does something meanwhile). */
  during?: () => void;
  now = () => this.at;
  async sleep(ms: number, signal?: AbortSignal): Promise<void> {
    this.naps += 1;
    if (ms >= 12 * HOUR) { // waits for somebody, not for a time
      await new Promise<void>((_, reject) => { if (signal?.aborted) reject(new Error('aborted')); signal?.addEventListener('abort', () => reject(new Error('aborted'))); });
    }
    await new Promise((resolve) => { setImmediate(resolve); });
    this.at += ms;
    this.during?.();
    if (signal?.aborted) throw new Error('aborted');
  }
}

export interface Plan { ms?: number; exit?: number; output?: string; files?: Record<string, Buffer>; refused?: string }
interface Running extends Required<Omit<Plan, 'refused'>> { t0: number; endAt: number; why: string; lost: boolean; minutes: number; results: string[] }

export class FakeMachine implements MachineChannel {
  readonly sent: Array<{ at: number; modes: string[]; text: string }> = [];
  looks = 0;
  /** How often a script really started, by job. */
  readonly ran = new Map<string, number>();
  /** What a job does there. */
  plan: (job: string) => Plan = () => ({});
  /** Messages that never arrive. */
  deaf = 0;
  /** Its disk is full: no cancel can be written there, and it says so. */
  full = false;
  /** Thrown by the next calls, one each. */
  readonly faults: Error[] = [];
  /** How long the model keeps waiting before it ends its turn. */
  turnMs = Infinity;
  /** Changes a piece on the way. */
  spoil?: (piece: Buffer) => Buffer;
  private readonly clock: FakeClock;
  private readonly said: Array<Marker & { shows: number }> = [];
  private readonly jobs = new Map<string, Running>();
  private readonly got = new Map<string, Map<string, Buffer>>();
  private awakeTill = 0; private turnTill = 0; private hookTill = 0;
  private readonly active: number[] = [];
  constructor(clock: FakeClock) { this.clock = clock; this.say(clock.at, 'ready', { v: 1, src: 'startup' }); }

  async start(): Promise<string> { return 'session_fake'; }

  async send(_machine: CloudMachine, text: string): Promise<void> {
    const blocks = [...text.matchAll(/<autark-job ([^>]*)>\s*([A-Za-z0-9+/=]*)\s*<\/autark-job>/g)].map(([, head, body]) => ({ a: Object.fromEntries([...head.matchAll(/([a-z0-9]+)="([^"]*)"/g)].map((m) => [m[1], m[2]])), body: Buffer.from(body, 'base64') }));
    this.sent.push({ at: this.clock.at, modes: blocks.map(({ a }) => (a.mode === 'wait' && a.hold ? 'hold' : a.mode)), text });
    const fault = this.faults.shift();
    if (fault) throw fault;
    if (this.deaf > 0) { this.deaf -= 1; return; }
    let now = Math.max(this.clock.at, this.hookTill);
    if (now > this.awakeTill) for (const job of this.jobs.values()) if (job.endAt > this.awakeTill) job.lost = true;
    for (const { a, body } of blocks) now = this.take(a, body, now);
    this.hookTill = now;
    this.awake(now);
  }

  async look(): Promise<Transcript> {
    this.looks += 1;
    const fault = this.faults.shift();
    if (fault) throw fault;
    const now = this.clock.at;
    return { markers: this.said.filter((one) => one.shows <= now).map(({ shows: _shows, ...marker }) => marker), turnOver: now >= this.turnTill, activeAt: Math.max(0, ...this.active.filter((at) => at <= now)) };
  }

  /** The files a job got, as they lie there. */
  files(job: string): Map<string, Buffer> { return this.got.get(job) ?? new Map(); }

  private take(a: Record<string, string>, body: Buffer, now: number): number {
    if (a.mode === 'put') {
      const files = this.got.get(a.id) ?? new Map<string, Buffer>(); this.got.set(a.id, files);
      files.set(a.file, Buffer.concat([files.get(a.file) ?? Buffer.alloc(0), body]));
      this.say(now, 'stored', { job: a.id, file: a.file, from: a.from, len: body.length, size: files.get(a.file)!.length });
    } else if (a.mode === 'run') {
      const plan = this.plan(a.id);
      if (plan.refused) { this.say(now, 'refused', { job: a.id, why: plan.refused, text: b64('no bash here') }); return now; }
      if (!this.jobs.has(a.id)) {
        this.ran.set(a.id, (this.ran.get(a.id) ?? 0) + 1);
        const ms = Math.min(plan.ms ?? 1_000, Number(a.minutes) * 60_000);
        this.jobs.set(a.id, { ms, exit: ms < (plan.ms ?? 0) ? 128 : plan.exit ?? 0, output: plan.output ?? 'done\n', files: plan.files ?? {}, t0: now, endAt: now + ms, why: ms < (plan.ms ?? 0) ? 'timeout' : 'exit', lost: false, minutes: Number(a.minutes), results: a.results.split(',').filter(Boolean) });
      }
      return this.report(a.id, now, Number(a.quick) * 1000);
    } else if (a.mode === 'wait' && a.hold) return this.report(a.id, now, Number(a.max) * 1000);
    else if (a.mode === 'wait') {
      const job = this.jobs.get(a.id);
      if (!job || job.lost || job.endAt <= now) return this.report(a.id, now, 0);
      this.turnTill = Math.min(job.endAt, now + this.turnMs);
      if (job.endAt <= this.turnTill) this.end(a.id, job);
      this.awake(this.turnTill);
    } else if (a.mode === 'cancel') {
      if (this.full) { this.say(now, 'refused', { job: a.id, why: 'error', text: b64('ENOSPC: no space left on device') }); return now; }
      const job = this.jobs.get(a.id);
      if (job && !job.lost && job.endAt > now) { this.unsay(a.id); job.endAt = now; job.exit = 128; job.why = 'cancelled'; job.ms = now - job.t0; this.turnTill = now; }
      if (!job) this.jobs.set(a.id, { ms: 0, exit: 130, output: '', files: {}, t0: now, endAt: now, why: 'cancelled', lost: false, minutes: 0, results: [] }); // its place is taken (runner.mjs cancel)
      return this.report(a.id, now, 0);
    } else if (a.mode === 'get') {
      const file = a.file ? this.jobs.get(a.id)?.files[decodeURIComponent(a.file)] : Buffer.from(this.jobs.get(a.id)?.output ?? '');
      if (!file) { this.say(now, 'missing', { job: a.id, file: a.file ?? '-' }); return now; }
      const piece = file.subarray(Number(a.from), Number(a.from) + Number(a.len));
      this.say(now, 'piece', { job: a.id, file: a.file ?? '-', from: a.from, len: piece.length, size: file.length, data: b64(this.spoil?.(piece) ?? piece) });
    }
    return now;
  }

  /** The hook's answer about a job after waiting up to `ms`; when it was given. */
  private report(id: string, now: number, ms: number): number {
    const job = this.jobs.get(id);
    if (!job || job.lost) { this.say(now, 'lost', { job: id, why: job ? 'asleep' : 'unknown' }); return now; }
    if (job.endAt <= now + ms) { this.end(id, job, now); return Math.max(now, job.endAt); }
    this.say(now + ms, 'running', { job: id, ms: now + ms - job.t0, out: 0 });
    return now + ms;
  }
  private end(id: string, job: Running, now = 0): void {
    const files = job.results.map((name) => { const file = job.files[decodeURIComponent(name)]; return `${name}:${file ? file.length : -1}:${file ? hash(file) : '-'}`; });
    this.say(Math.max(now, job.endAt), 'end', { job: id, exit: job.exit, why: job.why, ms: job.ms, out: job.output.length, files: files.join(',') || '-', tail: b64(job.output.slice(-4000)) });
  }
  private say(shows: number, kind: string, fields: Record<string, string | number>): void {
    this.said.push({ shows, kind, at: shows, fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v)])) });
    this.awake(shows);
  }
  private unsay(id: string): void { for (let i = this.said.length - 1; i >= 0; i -= 1) if (this.said[i].fields.job === id && this.said[i].shows > this.clock.at) this.said.splice(i, 1); }
  private awake(at: number): void { this.active.push(at); this.awakeTill = Math.max(this.awakeTill, at + AWAKE_MS); }
}

export class FakeFiles implements JobFiles {
  readonly in = new Map<string, Buffer>();
  readonly saved = new Map<string, Buffer>();
  readonly dropped: string[] = [];
  async kept(job: string, name: string): Promise<Buffer> { const bytes = this.in.get(`${job}/${name}`); if (!bytes) throw new Error('not kept'); return bytes; }
  async drop(job: string): Promise<void> { this.dropped.push(job); }
  async save(job: string, name: string, bytes: Buffer): Promise<string> { this.saved.set(`${job}/${name}`, bytes); return `/ws/cloud/${job}/${name}`; }
}

export const quiet = { warn: () => {} };
/** `unsent`: provably nothing left this PC; without it the message may have arrived. */
export const offline = (more: { unsent?: true } = {}) => new CloudError('offline', 'getaddrinfo ENOTFOUND api.anthropic.com', more);
/** The plan the machines run on, signed in and free. */
export const planRow = (more: Partial<Account> = {}): Account => ({ id: 'acc_one', provider: 'claude', auth: 'cli', enabled: true, state: 'ok', ...more } as Account);
export const machineRow = (more: Partial<CloudMachine> = {}): CloudMachine => ({ id: 'cm_one', name: 'Cloud machine', account: 'acc_one', session: 'session_fake', key: 'fake-key', startedAt: T0, state: 'ready', since: T0, ...more });
export const jobRow = (id: string, more: Partial<CloudJob> = {}): CloudJob => ({ id, machine: 'cm_one', name: id, agentId: 'ag_one', taskId: 'task_one', at: T0, minutes: 30, script: 'echo done\n', state: 'queued', files: [], results: [], ...more });
