// 2.1.107: the Claude cloud machines this PC started. A machine is opened in a window (cloud/claude/channel.ts), then looked
// at until its runner's signed line proves that it is set up; only such a line makes it ready, never the end of a command or
// what a model wrote. Whether it sleeps is read off the clock (shown), so nothing runs here while nothing happens there.
// What went wrong keeps one of a few reasons, each with its sentence (shared/text/cloud-text.ts) and its next step.
// The first machine is the person's start; a further one comes on an agent's word (cloud/further.ts). Their windows open one
// after another: they all start from the same folder, which is written anew each time.
// A plan switched off in Settings stands beside the state of its machines (off) and changes nothing else about them: a job that
// runs there is looked after to its end, a new one waits (cloud/line.ts, cloud/jobs.ts).
// Owns: the machines' records on this PC (kv cloud.machines) and every change of their state. Never: writes a devices row or
// a number, hands a record to the sync, shows the key, or judges a job (cloud/jobs.ts).

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import { againIn } from '../../shared/flow/again.ts';
import { newId } from '../../shared/ids.ts';
import { hasSession, limitUntil, OPEN_JOB, shown, type CloudJob, type CloudMachine, type CloudMachineView } from '../../shared/model/cloud-machine.ts';
import type { Account } from '../../shared/model/providers.ts';
import { CLOUD_TEXT } from '../../shared/text/cloud-text.ts';
import type { Logger } from '../contracts.ts';
import type { KvRepo } from '../store/kv.ts';
import { CloudError, type MachineChannel } from './channel.ts';
import type { Transcript } from './claude/transcript.ts';
import { hello } from './messages.ts';

export interface CloudClock { now(): number; /** Rejects when `signal` aborts. */ sleep(ms: number, signal?: AbortSignal): Promise<void> }

export interface MachineDeps {
  kv: Pick<KvRepo, 'get' | 'set' | 'delete' | 'list'>;
  channel: MachineChannel;
  /** Writes the repository a machine starts from and answers with its folder. */
  bundle(key: string): Promise<string>;
  /** The signed-in Claude Code plan a new machine runs on. */
  account(): string | undefined;
  /** Whether this plan is switched off now. */
  off(account: string): boolean;
  /** A record changed: windows read again, jobs that wait for it go on. */
  changed(id: string): void;
  clock: CloudClock;
  log: Pick<Logger, 'warn'>;
}

const NS = 'cloud.machines';
/** How long a started machine has to answer (usually about 11 s), apart from a single retry if the first look times out. */
const READY_MS = 120_000;
const READY_PACE = { first: 5_000, max: 20_000 };
export const SESSION_URL = 'https://claude.ai/code/';

export class CloudMachines {
  private readonly deps: MachineDeps;
  private readonly closing = new AbortController();
  /** What each plan's sign-in was when last heard of: only a change back to signed in is news. */
  private readonly signedIn = new Map<string, boolean>();
  /** Starts whose window is still to open or to close; it may read the folder also once its machine was removed here. */
  private opening = 0;
  private windows: Promise<unknown> = Promise.resolve();
  constructor(deps: MachineDeps) { this.deps = deps; }

  list(): CloudMachine[] {
    return this.deps.kv.list<CloudMachine>(NS).map((row) => this.asNow(row.value)).sort((a, b) => (a.addedAt ?? a.startedAt) - (b.addedAt ?? b.startedAt));
  }
  get(id: string): CloudMachine | undefined { const machine = this.deps.kv.get<CloudMachine>(NS, id); return machine && this.asNow(machine); }
  /** A start that met a used-up plan made no session: once the limit is over there is no machine a job could go to. */
  private asNow(machine: CloudMachine): CloudMachine {
    return machine.state === 'limit' && !machine.session && this.deps.clock.now() >= limitUntil(machine) ? { ...machine, state: 'failed', why: 'no_session' } : machine;
  }
  private known(id: string): CloudMachine {
    const machine = this.get(id);
    if (!machine) throw new WorkforceError('not_found', 'This cloud machine is not here any more.');
    return machine;
  }

  /** Everything a window, a phone or an agent may see of the machines; the key is not part of it. */
  views(jobs: readonly CloudJob[]): CloudMachineView[] {
    return this.list().map((machine) => {
      const open = jobs.filter((job) => job.machine === machine.id && OPEN_JOB.has(job.state)).sort((a, b) => a.at - b.at);
      const works = machine.off === undefined ? open : open.filter(({ state }) => state === 'running'); // on a switched-off plan the others only wait
      return {
        id: machine.id, name: machine.name, account: machine.account, state: shown(machine, works.length, this.deps.clock.now()), since: machine.since,
        ...(machine.why ? { why: machine.why } : {}), ...(machine.detail ? { detail: machine.detail } : {}), ...(machine.freeAt ? { freeAt: machine.freeAt } : {}), ...(machine.off === undefined ? {} : { off: machine.off }),
        ...(machine.session ? { url: `${SESSION_URL}${machine.session}` } : {}),
        jobs: open.map(({ id, name, state, at, sentAt, agentId }) => ({ id, name, state, at, ...(sentAt === undefined ? {} : { sentAt }), agentId })),
      };
    });
  }

  /** The person's start: this PC's first machine, or a failed one (`id`, else the first) anew under its name, with a new session
   *  and a new key. One that is there stays as it is. */
  start(id?: string): CloudMachine {
    const first = this.list()[0];
    const before = id === undefined ? first : this.known(id);
    if (before && (before.state === 'starting' || (before.session && before.state !== 'failed'))) return before;
    if (this.startsNow()) throw new WorkforceError('unavailable', CLOUD_TEXT.oneStart);
    const account = !before || before.id === first.id ? this.deps.account() : first.account;
    if (!account) throw new WorkforceError('unavailable', CLOUD_TEXT.signIn);
    return this.begin(account, before);
  }

  /** One more on this plan, with its window out of the way; one whose start failed before is taken anew. `needed` is asked when its
   *  turn comes and right before the window opens: if not, it is as if nobody had asked. */
  further(account: string, needed: (machine: CloudMachine) => boolean): CloudMachine {
    const spent = this.list().slice(1).find((machine) => machine.state === 'failed' && !hasSession(machine));
    return this.begin(account, spent, needed);
  }

  /** Whether a machine is on its way, or a window of a start is still open. */
  startsNow(): boolean { return this.opening > 0 || this.list().some((machine) => machine.state === 'starting'); }

  private begin(account: string, before?: CloudMachine, needed?: (machine: CloudMachine) => boolean): CloudMachine {
    const now = this.deps.clock.now();
    const all = this.list(); const names = all.map((machine) => machine.name); const last = all.at(-1);
    let name = before?.name ?? 'Cloud machine';
    for (let n = 2; !before && names.includes(name); n += 1) name = `Cloud machine ${n}`;
    const machine: CloudMachine = {
      id: before?.id ?? newId('cm', now), name, account, key: randomBytes(24).toString('base64url'), startedAt: now, addedAt: before?.addedAt ?? before?.startedAt ?? Math.max(now, last ? (last.addedAt ?? last.startedAt) + 1 : 0), state: 'starting', since: now,
    };
    this.opening += 1;
    this.save(machine);
    void this.open(machine, needed && (() => needed(machine) || this.undo(machine, before)));
    return machine;
  }

  /** One look now, on the person's word: the state it finds stands. */
  async check(id: string): Promise<CloudMachine> {
    const machine = this.known(id);
    if (!machine.session && (machine.state === 'starting' || machine.state === 'limit')) return machine; // no session to look at; a limit stands until its time
    try {
      if (!machine.session) throw new CloudError('other', '', { why: 'no_session' });
      if (!this.seen(machine, await this.deps.channel.look(machine))) throw new CloudError('other', '', { why: 'no_answer' });
    } catch (error) { this.fault(machine, error); }
    return this.get(id) ?? machine;
  }

  rename(id: string, name: string): CloudMachine {
    const machine = { ...this.known(id), name };
    this.save(machine);
    return machine;
  }

  remove(id: string): void {
    this.known(id);
    this.deps.kv.delete(NS, id);
    this.deps.changed(id);
  }

  /** What a look proved: any signed line shows that the machine is set up and reachable. False when there is none. */
  seen(machine: CloudMachine, transcript: Transcript): boolean {
    if (!transcript.markers.length) return false;
    this.turn(machine, { state: 'ready', activeAt: Math.max(machine.activeAt ?? 0, transcript.activeAt ?? 0, ...transcript.markers.map((marker) => marker.at)) });
    return true;
  }

  /** What a call to the machine failed with, as its state. */
  fault(machine: CloudMachine, error: unknown): void {
    if (!(error instanceof CloudError)) this.deps.log.warn('cloud machine', { error: String(error) });
    const fault = error instanceof CloudError ? error : new CloudError('other', error instanceof Error ? error.message : String(error), { why: 'setup' });
    if (fault.fault === 'signed_out') { this.signedIn.set(machine.account, false); this.turn(machine, { state: 'signed_out' }); }
    else if (fault.fault === 'limit') this.turn(machine, { state: 'limit', ...(fault.freeAt && fault.freeAt > this.deps.clock.now() ? { freeAt: fault.freeAt } : {}) }); // a time that is over tells nothing
    else this.turn(machine, { state: 'failed', why: fault.why ?? fault.fault, ...(fault.message ? { detail: fault.message } : {}) });
  }

  /** A plan's row changed: its machines keep whether it is switched off, and those that waited for its sign-in are looked at once. */
  accountChanged(account: Pick<Account, 'id' | 'state'>): void {
    this.switched(account.id);
    const was = this.signedIn.get(account.id);
    const now = account.state === 'ok';
    this.signedIn.set(account.id, now);
    if (!now || was !== false) return;
    for (const machine of this.list()) if (machine.account === account.id && machine.state === 'signed_out') void this.check(machine.id);
  }

  /** Keeps with the machines, of one plan or of all, whether their plan is switched off now. */
  private switched(account?: string): void {
    for (const machine of this.list()) if ((account ?? machine.account) === machine.account && (machine.off !== undefined) !== this.deps.off(machine.account)) this.save(machine);
  }

  /** After a start of Autark: a machine whose window we no longer watch is looked at, or failed when it never got a session. */
  recover(): void {
    this.switched();
    for (const machine of this.list()) {
      if (machine.state === 'starting' && !machine.session) this.fault(machine, new CloudError('other', '', { why: 'window_closed' }));
      else if (machine.state === 'starting' || machine.state === 'signed_out') void this.check(machine.id);
    }
  }

  close(): void { this.closing.abort(); }

  /** The start is not needed any more: the list is as it was. */
  private undo(machine: CloudMachine, before?: CloudMachine): false {
    if (before) this.save(before); else this.remove(machine.id);
    return false;
  }

  /** The window of one start, once those before it are closed; its session, or undefined when nothing was started. */
  private window(machine: CloudMachine, go?: () => boolean): Promise<string | undefined> {
    // The key first: a start that was removed or withdrawn is not asked about again, which would bring its row back.
    const still = () => !this.closing.signal.aborted && this.get(machine.id)?.key === machine.key && go?.() !== false;
    const run = this.windows.then(async () => {
      if (!still()) return undefined;
      const folder = await this.deps.bundle(machine.key);
      return this.deps.channel.start(machine, folder, hello(), go !== undefined, still);
    }).finally(() => { this.opening -= 1; });
    this.windows = run.catch(() => undefined);
    return run;
  }

  private async open(machine: CloudMachine, go?: () => boolean): Promise<void> {
    try {
      const session = await this.window(machine, go);
      if (session === undefined) return;
      this.turn(machine, { state: 'starting', session });
      const until = this.deps.clock.now() + READY_MS;
      let last: CloudError | undefined; let extra = false;
      for (let look = 1; ; look += 1) {
        await this.deps.clock.sleep(againIn(look, READY_PACE), this.closing.signal);
        const current = this.get(machine.id);
        if (current?.key !== machine.key || current.state !== 'starting') return; // removed, restarted or checked meanwhile
        if (extra && current.off !== undefined) break;
        try { if (this.seen(current, await this.deps.channel.look(current))) return; last = undefined; } catch (error) {
          if (!(error instanceof CloudError) || !['offline', 'other'].includes(error.fault)) throw error;
          last = error; // a session that was made a moment ago may not be readable yet
          // 2.1.256: one local CLI timeout can take the whole two minutes. Give that session one more
          // look after the usual pause, not a second start or send. Its group waits out the previous CLI.
          if (look === 1 && error.fault === 'offline' && this.deps.clock.now() >= until) { extra = true; continue; }
        }
        if (extra || this.deps.clock.now() >= until) break;
      }
      throw last?.why === 'slow' ? last : new CloudError('other', last?.message ?? '', { why: 'no_answer' });
    } catch (error) { if (!this.closing.signal.aborted) this.fault(machine, error); }
  }

  /** The record in a new state. A look or a start of an earlier session (another key) changes nothing. */
  private turn(machine: CloudMachine, next: Partial<CloudMachine> & Pick<CloudMachine, 'state'>): void {
    const { why: _why, detail: _detail, freeAt: _freeAt, ...current } = this.get(machine.id) ?? {} as CloudMachine;
    if (current.key !== machine.key || this.closing.signal.aborted) return;
    // A limit met again counts anew: without a time from Claude the next try is measured from the last one (jobs.ts).
    this.save({ ...current, ...next, since: current.state === next.state && next.state !== 'limit' ? current.since : this.deps.clock.now() });
  }

  /** Every record is written here, so each one says whether its plan is switched off. */
  private save({ off, ...machine }: CloudMachine): void {
    const now = this.deps.clock.now();
    this.deps.kv.set(NS, machine.id, this.deps.off(machine.account) ? { ...machine, off: off ?? now } : machine, now);
    this.deps.changed(machine.id);
  }
}
