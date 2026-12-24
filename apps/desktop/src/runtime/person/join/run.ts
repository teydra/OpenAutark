// This device joins a My ID (joining, 24.12.2026): it finds who answers for a number typed or scanned, shows two digits, and once
// one device proved them it gives its word and takes the list.
// - A typed number needs the server: what the own network says waits until the server has answered too, so nobody on the own
//   network can be the only one that is asked. A scanned code names its device, so there either way is enough.
// - From the moment its word went out the join may have happened on the other side. Then nothing ends it but the list, or that
//   device itself saying that it never came in: the connection may break and this app may close in between (#on, resume).
// - Until the list was taken this device is in nothing, and it never says otherwise.
// Owns: the steps and what the screen is told. Never: the digits' rules (request.ts), the record (speaker.ts), the lock (joining.ts).

import type { JoinStop } from '../../../shared/model/my-id.ts';
import { longOf, personNumberOf, type ScanCode } from '../../../shared/person/index.ts';
import type { Clock, Logger } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import type { Speaker } from '../index.ts';
import { cardOf, type Card } from '../notes.ts';
import { askList } from './list-ask.ts';
import { Request, type Found, type Right, type Stop } from './request.ts';
import { LONG } from './sealed.ts';
import type { ServerLine } from './server-line.ts';
import type { Tries } from './tries.ts';
import { CODES, JOIN_MS } from './words.ts';

export type Target = { number: string } | { code: ScanCode };
export interface RunState { digits?: string; until?: number; scanned?: true; proved?: true; stop?: JoinStop; soon?: true; again?: number }
/** It is in, through `by`. */
export interface Came { root: string; by: string; card?: Card }

const CONNECT_MS = 10_000;
/** When it asks for the list once more after its word went out and none came. Then with the next start or network. */
const LATER = [0, 5_000, 20_000, 60_000, 5 * 60_000];

export interface JoinRunDeps {
  clock: Clock;
  timers: Timers;
  log: Logger;
  tries: Tries;
  card(): Card;
  /** Who signs here; it takes the record's lock when nobody has it. It throws when another window has it, and with `resumes`
   *  when the key whose word went out cannot be opened right now. */
  speaker(resumes?: boolean): Promise<Speaker>;
  line(speaker: Speaker, key: string): ServerLine;
  /** Devices of that number on the own network, one after the other; it ends when nobody else is expected. */
  near?(to: Target, found: (found: Found) => void): Promise<void>;
  /** This device is in another My ID: it leaves that one now. */
  leave(): Promise<void>;
  came(came: Came): void;
  /** Nothing goes on here any more, and it is in nothing new. */
  idle(): void;
  changed(): void;
}

interface Run { to: Target; over: boolean; bound: boolean; request?: Request; line?: ServerLine; stop?: Stop; wake?: () => void }
const numberIn = (to: Target): string => 'number' in to ? to.number : to.code.number;

export class JoinRun {
  readonly #deps: JoinRunDeps;
  #run: Run | undefined;

  constructor(deps: JoinRunDeps) { this.#deps = deps; }

  /** Undefined: this device does not ask. With the digits, so only for the window that shows them. */
  state(): RunState | undefined {
    const run = this.#run;
    if (!run) return undefined;
    const scanned = 'code' in run.to ? { scanned: true as const } : {};
    if (run.stop) return { ...scanned, ...run.stop };
    if (run.bound || run.request?.proved) return { ...scanned, proved: true };
    return { ...scanned, ...run.request?.shown };
  }

  /** Its word is out, or a device proved the digits: nobody can say that it did not come in. */
  get bound(): boolean { return this.#run !== undefined && !this.#run.over && (this.#run.bound || this.#run.request?.proved === true); }
  get busy(): boolean { return this.#run !== undefined && !this.#run.over; }

  /** Comes back at once; the rest shows in `state`. */
  async start(to: Target): Promise<void> {
    if (this.bound) return;
    this.#drop(this.#run);
    const { tries, changed } = this.#deps;
    const run: Run = this.#run = { to, over: false, bound: false };
    const rest = 'number' in to ? tries.rest(to.number) : undefined;
    if (rest !== undefined) { this.#stop(run, { stop: 'rest', again: rest }); return; }
    changed();
    let speaker: Speaker;
    let key: string;
    try {
      speaker = await this.#deps.speaker();
      if (run.over) { if (!this.busy) this.#deps.idle(); return; } // cancelled before the key was there: nobody lets go of it otherwise
      key = await speaker.newKey();
    } catch (error) {
      if (run.over) return; // cancelled meanwhile, which let go of the key: no error of anybody's
      this.#drop(run);
      this.#run = undefined;
      this.#deps.idle();
      changed();
      throw error;
    }
    if (!run.over) void this.#ask(run, speaker, key).catch((error: unknown) => this.#broke(run, error));
  }

  /** "New numbers": once more for what was asked last. */
  async again(): Promise<void> { if (this.#run && !this.bound) await this.start(this.#run.to); }

  cancel(): void {
    if (!this.#run || this.bound) return;
    this.#drop(this.#run);
    this.#run = undefined;
    this.#deps.idle();
    this.#deps.changed();
  }

  /** The app started, or the network came back: a word that went out and got no list goes on. It comes back once that has begun. */
  async resume({ key, root, by }: { key: string; root?: string; by?: string }): Promise<void> {
    if (this.busy) { this.#run!.wake?.(); return; }
    if (!root || !by) return;
    const number = await personNumberOf(await longOf(root));
    const speaker = await this.#deps.speaker(true);
    const run: Run = this.#run = { to: { number }, over: false, bound: true };
    void this.#on(run, speaker, { key, root, by, told: [] }).catch((error: unknown) => this.#broke(run, error));
  }

  stop(): void { this.#drop(this.#run); this.#run = undefined; }

  // ---------------------------------------------------------------- one run

  async #ask(run: Run, speaker: Speaker, key: string): Promise<void> {
    const { tries, clock, timers, changed, card } = this.#deps;
    const line = run.line = this.#deps.line(speaker, key);
    const request = run.request = new Request({ to: run.to, key, kind: card().kind, tries, clock, timers, changed });
    void this.#find(run, line, request).catch((error: unknown) => this.#broke(run, error));
    const outcome = await request.outcome;
    if (run.over || run.stop) return;
    if ('stop' in outcome) {
      const rest = 'number' in run.to && outcome.stop === 'no-match' ? tries.rest(run.to.number) : undefined;
      this.#stop(run, rest === undefined ? outcome : { stop: 'rest', again: rest });
    } else await this.#join(run, speaker, key, outcome);
  }

  async #find(run: Run, line: ServerLine, request: Request): Promise<void> {
    const typed = 'number' in run.to;
    const early: Found[] = [];
    let open = !typed;
    const near = this.#deps.near?.(run.to, (found) => { if (open) request.add(found); else early.push(found); }).catch(() => {});
    let why: Stop | undefined;
    try {
      if (!await line.ready(CONNECT_MS)) why = { stop: 'offline' };
      else { const found = await line.find(numberIn(run.to)); if (found) request.add(found); }
    } catch (error) {
      const { code, wait } = ((error as { details?: unknown } | null)?.details ?? {}) as { code?: unknown; wait?: unknown };
      why = code === 'blocked' || code === 'rate_limited'
        ? { stop: 'busy', again: this.#deps.clock.now() + (typeof wait === 'number' && wait > 0 ? wait : 60) * 1_000 }
        : { stop: 'offline' };
    }
    if (run.over) return;
    if (why && typed) { this.#stop(run, why); request.cancel(); return; }
    open = true;
    for (const found of early) request.add(found);
    await near;
    request.complete();
  }

  async #join(run: Run, speaker: Speaker, key: string, { root, by, proven, talk, told }: Right): Promise<void> {
    run.bound = true;
    this.#deps.changed();
    const no = (stop: JoinStop): void => { talk.end(CODES.cancelled); this.#stop(run, { stop }); };
    const may = speaker.mayJoin({ root, by });
    if (may) return no(may);
    await this.#deps.leave();
    if (run.over) { talk.end(CODES.cancelled); return; }
    const word = speaker.joinBy({ root, by, join: proven.join });
    if (typeof word === 'string') return no(word);
    const list = await new Promise<{ list: unknown; card?: Card } | undefined>((resolve) => {
      const timer = this.#deps.timers.set(() => resolve(undefined), JOIN_MS);
      const done = (value?: { list: unknown; card?: Card }): void => { this.#deps.timers.clear(timer); resolve(value); };
      talk.expect(LONG);
      talk.hear({
        word: (said) => { const card = cardOf(said.card); done(said.t === 'list' ? { list: said.list, ...(card ? { card } : {}) } : undefined); },
        end: () => done(),
      });
      talk.say({ t: 'join', sig: word.sig, card: this.#deps.card() });
    });
    talk.end(list ? CODES.done : CODES.timeout);
    if (run.over || (list && this.#took(run, speaker, { root, by, told }, list))) return;
    await this.#on(run, speaker, { key, root, by, told });
  }

  /** Its word is out and there is no list yet: every device that answers may give it. */
  async #on(run: Run, speaker: Speaker, { key, root, by, told }: { key: string; root: string; by: string; told: unknown[] }): Promise<void> {
    this.#deps.changed();
    const line = run.line ??= this.#deps.line(speaker, key);
    for (const ms of LATER) {
      await this.#rest(run, ms);
      if (run.over) return;
      for (const found of await this.#everybody(run, line)) {
        if (found.person.root !== root) continue;
        // The one that let it in comes first: it alone can say that it never did.
        for (const { pub } of [...found.person.devices].sort((a, b) => Number(b.pub === by) - Number(a.pub === by))) {
          const answer = await askList({ found, pub, kind: this.#deps.card().kind, key, sign: (data) => speaker.sign(data, 'next'), timers: this.#deps.timers });
          if (run.over) return;
          if (answer.is === 'list' && this.#took(run, speaker, { root, by: pub, told }, answer)) return;
          if (answer.is === 'notice') return this.#forget(run, speaker, 'removed');
          if (answer.is === 'unknown' && pub === by) return this.#forget(run, speaker, 'late');
        }
      }
    }
    this.#stop(run, { stop: 'nobody' }); // the record keeps it: the next start or network asks again
  }

  async #everybody(run: Run, line: ServerLine): Promise<Found[]> {
    const all: Found[] = [];
    const near = this.#deps.near?.(run.to, (found) => all.push(found)).catch(() => {});
    try { if (await line.ready(CONNECT_MS)) { const found = await line.find(numberIn(run.to)); if (found) all.push(found); } } catch { /* the next time */ }
    await near;
    return all;
  }

  /** False: this was no list it can stand in. */
  #took(run: Run, speaker: Speaker, { root, by, told }: { root: string; by: string; told: unknown[] }, { list, card }: { list: unknown; card?: Card }): boolean {
    const is = speaker.joined(list, told);
    if (is === 'refused') return false;
    if (is !== 'in') { this.#stop(run, { stop: is }); return true; }
    this.#deps.tries.joined(numberIn(run.to));
    this.#drop(run);
    this.#run = undefined;
    this.#deps.came({ root, by, ...(card ? { card } : {}) });
    return true;
  }

  /** It never came in, or is out again: the key that gave its word is worth nothing now. */
  async #forget(run: Run, speaker: Speaker, stop: JoinStop): Promise<void> {
    await speaker.newKey();
    this.#stop(run, { stop });
  }

  #rest(run: Run, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const go = (): void => { this.#deps.timers.clear(timer); delete run.wake; resolve(); };
      const timer = this.#deps.timers.set(go, ms);
      run.wake = go;
    });
  }

  #broke(run: Run, error: unknown): void {
    if (run.over || run.stop) return;
    this.#deps.log.warn('My ID: joining stopped', { error: error instanceof Error ? error.message : 'unknown' });
    this.#stop(run, { stop: 'late' });
  }

  /** It stands still and says why; the screen offers what helps. */
  #stop(run: Run, stop: Stop): void {
    if (run.over || run.stop) return;
    this.#drop(run);
    if (this.#run !== run) return;
    run.stop = stop;
    this.#deps.idle();
    this.#deps.changed();
  }

  #drop(run: Run | undefined): void {
    if (!run || run.over) return;
    run.over = true;
    run.request?.cancel();
    run.line?.stop();
    run.wake?.();
  }
}
