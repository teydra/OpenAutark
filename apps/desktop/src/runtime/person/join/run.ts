// This device joins a My ID (joining, 24.12.2026): it finds who answers for a number typed or scanned, shows digits, and once
// one device proved them it gives its word and takes the list. It asks two ways at once (lanes.ts); here they are one.
// - The old way with a typed number needs the server: what the own network says waits until the server has answered too, and all of them
//   are asked together. A scanned code names its device, so there either way is enough.
// - From the moment its word went out the join may have happened on the other side. Then nothing ends it but the list, or that
//   device itself saying that it never came in: the connection may break and this app may close in between (#on, resume).
// - Until the list was taken this device is in nothing, and it never says otherwise.
// Owns: the steps and what the screen is told. Never: the digits' rules (request.ts), the record (speaker.ts), the lock (joining.ts).

import { randomBytes } from 'node:crypto';
import type { JoinStop } from '../../../shared/model/my-id.ts';
import { longOf, personNumberOf } from '../../../shared/person/index.ts';
import { utf8 } from '../../../shared/bytes.ts';
import type { Clock, Logger } from '../../contracts.ts';
import type { Pairing } from '../../devices/typed.ts';
import type { Timers } from '../../flow/timers.ts';
import type { Speaker } from '../index.ts';
import { cardOf, type Card } from '../notes.ts';
import { Lanes, type LanesEnd, type NearTo, type Target } from './lanes.ts';
import { askList } from './list-ask.ts';
import type { Found, Right, Stop } from './request.ts';
import { LONG } from './sealed.ts';
import { CONNECT_MS } from './search.ts';
import type { ServerLine } from './server-line.ts';
import type { Tries } from './tries.ts';
import { CODES, JOIN_MS } from './words.ts';

export type { Target };
/** `older`: a device that knows only two digits holds the request too. */
export interface RunState { digits?: string; until?: number; older?: true; scanned?: true; proved?: true; stop?: JoinStop; soon?: true; again?: number }
/** This device's word for the one that lets it in, and what that one says to it. */
export interface Word { key: string; join: string; sig: string; card: Card }
export type AskWith = (word: Word) => Promise<{ list: unknown; card?: Card } | 'no' | undefined>;
/** It is in, through `by`. */
export interface Came { root: string; by: string; card?: Card }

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
  /** The new way (lanes.ts). Absent: only the old one. */
  pairing?: Pairing;
  /** Devices of that number on the own network, one after the other; it ends when nobody else is expected. */
  near?(to: NearTo, found?: (found: Found) => void, place?: (at: string) => void): Promise<void>;
  /** This device is in another My ID: it leaves that one now, unless its key there is silent. */
  leave(): Promise<void>;
  came(came: Came): void;
  /** Nothing goes on here any more, and it is in nothing new. */
  idle(): void;
  changed(): void;
}

interface Run { to: Target; over: boolean; bound: boolean; lanes?: Lanes; line?: ServerLine; stop?: Stop; wake?: () => void }
const numberIn = (to: Target): string | undefined => 'number' in to ? to.number : 'code' in to ? to.code.number : undefined;

export class JoinRun {
  readonly #deps: JoinRunDeps;
  #run: Run | undefined;
  /** A restart can still be opening its key when the service stops, before there is a run to drop. */
  #generation = 0;

  constructor(deps: JoinRunDeps) { this.#deps = deps; }

  /** Undefined: this device does not ask. With the digits, so only for the window that shows them. */
  state(): RunState | undefined {
    const run = this.#run;
    if (!run) return undefined;
    const scanned = !('number' in run.to) ? { scanned: true as const } : {};
    if (run.stop) return { ...scanned, ...run.stop };
    if (run.bound || run.lanes?.proved) return { ...scanned, proved: true };
    return { ...scanned, ...run.lanes?.shown };
  }

  /** Its word is out, or a device proved the digits: nobody can say that it did not come in. */
  get bound(): boolean { return this.#run !== undefined && !this.#run.over && (this.#run.bound || this.#run.lanes?.proved === true); }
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
    const generation = this.#generation;
    const number = await personNumberOf(await longOf(root));
    if (generation !== this.#generation) return;
    let speaker: Speaker;
    try { speaker = await this.#deps.speaker(true); }
    catch (error) { if (generation !== this.#generation) return; throw error; }
    if (generation !== this.#generation) return; // the service released the lock on stop
    const run: Run = this.#run = { to: { number }, over: false, bound: true };
    void this.#on(run, speaker, { key, root, by, told: [] }).catch((error: unknown) => this.#broke(run, error));
  }

  /** Through a device that a company knows as this person's own (linked.ts): the company's line proved both, so nobody types digits.
   *  What comes to nothing here says nothing on the screen, because nobody asked for it. */
  async known({ root, by }: { root: string; by: string }, ask: AskWith): Promise<void> {
    if (this.busy) return;
    this.#drop(this.#run);
    const generation = this.#generation;
    const number = await personNumberOf(await longOf(root));
    if (this.busy || generation !== this.#generation) return;
    const run: Run = this.#run = { to: { number }, over: false, bound: true };
    const quiet = (): void => {
      if (run.over) return;
      this.#drop(run);
      this.#run = undefined;
      this.#deps.idle();
      this.#deps.changed();
    };
    let speaker: Speaker;
    let key: string;
    try {
      speaker = await this.#deps.speaker();
      if (run.over) { if (!this.busy) this.#deps.idle(); return; }
      key = await speaker.newKey();
    } catch { quiet(); return; } // another window has the lock, or the key cannot be kept just now: the next round
    void (async () => {
      if (run.over) return;
      const join = randomBytes(16).toString('base64url');
      const word = speaker.mayJoin({ root, by }) ?? speaker.joinBy({ root, by, join });
      if (typeof word === 'string') { quiet(); return; }
      const given = await ask({ key, join, sig: word.sig, card: this.#deps.card() }).catch(() => undefined);
      if (run.over) return;
      if (given === 'no') { await speaker.newKey(); quiet(); return; } // it said so itself: the word is worth nothing
      if (given && await this.#took(run, speaker, { root, by, told: [] }, given)) return;
      await this.#on(run, speaker, { key, root, by, told: [] });
    })().catch((error: unknown) => this.#broke(run, error));
  }

  stop(): void { this.#generation++; this.#drop(this.#run); this.#run = undefined; }

  // ---------------------------------------------------------------- one run

  async #ask(run: Run, speaker: Speaker, key: string): Promise<void> {
    const { tries, clock, timers, changed, card, near, pairing } = this.#deps;
    const lanes = run.lanes = new Lanes({
      to: run.to, key, card, tries, clock, timers, changed, ...(pairing ? { pairing } : {}), ...(near ? { near } : {}),
      sign: (text) => speaker.sign(utf8(text), 'next'),
      line: () => run.line ??= this.#deps.line(speaker, key),
      removed: (by) => speaker.mayJoin(by) === 'removed',
      word: async ({ at, ...by }) => {
        run.bound = true;
        changed();
        return this.#word(run, speaker, by, () => Math.abs(clock.now() - at) > JOIN_MS);
      },
      took: (by, given) => this.#took(run, speaker, { ...by, told: [] }, given),
      broke: (error) => this.#log(error),
    });
    void lanes.run().catch((error: unknown) => this.#broke(run, error));
    const end = await lanes.outcome;
    if (run.over || run.stop) return;
    if ('stop' in end) {
      const { stop } = end;
      const rest = 'number' in run.to && stop.stop === 'no-match' ? tries.rest(run.to.number) : undefined;
      this.#stop(run, rest === undefined ? stop : { stop: 'rest', again: rest });
    } else if ('out' in end) {
      if (end.no) await this.#forget(run, speaker, end.no); // it said so itself: the word is worth nothing
      else await this.#on(run, speaker, { key, ...end.out, told: [] });
    } else {
      const { right } = end;
      await this.#join(run, speaker, key, right).catch((error: unknown) => {
        right.talk.end(CODES.cancelled); // the other one waits for its word, and on the own network nothing else ends that
        throw error;
      });
    }
  }

  /** This device's word for the one that proved it, or why it gives none; undefined: the run is over. */
  async #word(run: Run, speaker: Speaker, by: { root: string; by: string; join: string }, late: () => boolean): Promise<{ sig: string } | JoinStop | undefined> {
    const may = late() ? 'late' : speaker.mayJoin(by);
    if (may) return may;
    await this.#deps.leave();
    if (run.over) return undefined;
    return late() ? 'late' : speaker.joinBy(by);
  }

  async #join(run: Run, speaker: Speaker, key: string, { root, by, at, proven, talk, told }: Right): Promise<void> {
    run.bound = true;
    this.#deps.changed();
    const no = (stop: JoinStop): void => { talk.end(CODES.cancelled); this.#stop(run, { stop }); };
    // The other one waits this long for the word. After sleep it is over there, and the My ID this device is in must not go for nothing.
    const late = (): boolean => talk.over || Math.abs(this.#deps.clock.now() - at) > JOIN_MS;
    const word = await this.#word(run, speaker, { root, by, join: proven.join }, late);
    if (!word) { talk.end(CODES.cancelled); return; }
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
    if (run.over || (list && await this.#took(run, speaker, { root, by, told }, list))) return;
    await this.#on(run, speaker, { key, root, by, told });
  }

  /** Its word is out and there is no list yet: every device that answers may give it. */
  async #on(run: Run, speaker: Speaker, { key, root, by, told }: { key: string; root: string; by: string; told: unknown[] }): Promise<void> {
    this.#deps.changed();
    if (run.over) return;
    const line = run.line ??= this.#deps.line(speaker, key);
    const number = numberIn(run.to) ?? await personNumberOf(await longOf(root)); // a code of the new kind names none
    for (const ms of LATER) {
      await this.#rest(run, ms);
      if (run.over) return;
      const all = await this.#everybody(run, line, number);
      if (run.over) return;
      for (const found of all) {
        if (found.person.root !== root) continue;
        // The one that let it in comes first: it alone can say that it never did.
        for (const { pub } of [...found.person.devices].sort((a, b) => Number(b.pub === by) - Number(a.pub === by))) {
          const answer = await askList({ found, pub, kind: this.#deps.card().kind, key, sign: (data) => speaker.sign(data, 'next'), timers: this.#deps.timers });
          if (run.over) return;
          if (answer.is === 'list' && await this.#took(run, speaker, { root, by: pub, told }, answer)) return;
          if (answer.is === 'notice') return this.#forget(run, speaker, 'removed');
          if (answer.is === 'unknown' && pub === by) return this.#forget(run, speaker, 'late');
        }
      }
    }
    this.#stop(run, { stop: 'nobody' }); // the record keeps it: the next start or network asks again
  }

  async #everybody(run: Run, line: ServerLine, number: string): Promise<Found[]> {
    const all: Found[] = [];
    const near = this.#deps.near?.('code' in run.to ? { number, at: run.to.code.at } : { number }, (found) => all.push(found)).catch(() => {});
    try { if (await line.ready(CONNECT_MS) && !run.over) { const found = await line.find(number); if (found) all.push(found); } } catch { /* the next time */ }
    await near;
    return all;
  }

  /** False: this was no list it can stand in. */
  async #took(run: Run, speaker: Speaker, { root, by, told }: { root: string; by: string; told: unknown[] }, { list, card }: { list: unknown; card?: Card }): Promise<boolean> {
    if (speaker.leavesFor(list, told)) { // only now: without this list it stays where it is
      await this.#deps.leave();
      if (run.over) return true;
    }
    const is = speaker.joined(list, told);
    if (is === 'refused') return false;
    if (is !== 'in') { this.#stop(run, { stop: is }); return true; }
    const number = numberIn(run.to);
    if (number !== undefined) this.#deps.tries.joined(number);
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
    this.#log(error);
    this.#stop(run, { stop: 'late' });
  }
  #log(error: unknown): void { this.#deps.log.warn('My ID: joining stopped', { error: error instanceof Error ? error.message : 'unknown' }); }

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
    run.lanes?.stop();
    run.line?.stop();
    run.wake?.();
  }
}
