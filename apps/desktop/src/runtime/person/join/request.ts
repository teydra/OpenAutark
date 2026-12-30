// One request of a new device (My ID, joining): the same two digits asked of every device that answers for the number, by the
// server and on the own network together, until exactly one of them has proved that the person typed them there.
// - The first wrong proof ends it for all of them. It is counted on the disk before the proof is looked at (tries.ts).
// - Two right proofs: neither is taken.
// - Two My IDs behind one number: no digits, nobody is taken. A scanned code names its device, so there this cannot happen.
// - A device that refused the request and goes on taking digits for somebody else's would try these two against that one alone. So for
//   a typed number they show only once the server has answered for every device, and not at all while such a one holds no request of
//   ours by any way; if it turns out later, they end. Such a refusal is one the device hears nothing of (words.ts UNHEARD), and
//   `full` on the own network.
// - After a scan the digits show only once that device itself said, sealed, that it holds the request (`here`).
// - Before the one that proved it is taken, all others are asked whether it was removed.
// - A no of the person on one device ends it for all of them, and only as that device's sealed word. An end code alone
//   ends it for that one device, and the others are asked on.
// Owns: whom it asks, the digits, what ends it. Never: how a device is found (run.ts), the list, what comes after the proof.

import { CounterCipher, DigitRequest, newDigits, NoMatch, openTalk, sealJson, type Asked, type Proven } from '../../../shared/link/index.ts';
import type { JoinStop, MyDeviceKind } from '../../../shared/model/my-id.ts';
import type { ScanCode } from '../../../shared/person/index.ts';
import type { Clock } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import type { RelayPerson } from '../../devices/rendezvous/relay-shapes.ts';
import type { Talk } from '../../devices/rendezvous/talk.ts';
import { verify } from '../own.ts';
import { SealedTalk } from './sealed.ts';
import { saysOut, TOLD } from './told.ts';
import type { Tries } from './tries.ts';
import { CODES, HERE_MS, OPEN_MS, OTHERS_MS, UNHEARD, VERSION } from './words.ts';

export interface First { e: string; c: string; scanned?: true }
/** Somebody who has the number, checked (relay-wire.ts personIn), and the way to ask one of their devices. */
export interface Found { person: RelayPerson; /** On the own network, not through the server. */ near?: true; ask(fp: string, first: First): Promise<Talk> }
export interface Stop { stop: JoinStop; soon?: true; again?: number }
/** `at`: when it proved the digits. `told`: what the others answered about it, for the list (speaker.ts joined). */
export interface Right { root: string; by: string; at: number; proven: Proven; talk: SealedTalk; told: unknown[] }

/** How many devices it asks. The server names eight at most in one search; the own network and later searches add others. */
const MOST = 16;
/** A wrong proof sooner than this is said as such (`soon`): nobody types two digits this fast. */
const SOON_MS = 3_000;

interface One { fp: string; pub: string; near?: true; asked: Asked; talk: SealedTalk; proven?: Proven; told?: true }
type Device = RelayPerson['devices'][number];
/** All live and pending ways to this device share one request. A way that handed it over stays quiet until the last one goes. */
interface Session { message: Promise<Asked>; active: number; moved: Set<'near' | 'server'> }

interface Deps {
  to: { number: string } | { code: ScanCode };
  /** The key this device joins with. */
  key: string;
  kind: MyDeviceKind;
  /** The first two of the four the new way shows (lanes.ts), and that request's name for whoever hears both. */
  digits?: string;
  ask2?: string;
  tries: Tries;
  clock: Clock;
  timers: Timers;
  changed(): void;
}

export class Request {
  readonly #deps: Deps;
  readonly #digits: string;
  readonly #code: ScanCode | undefined;
  readonly #ones = new Set<One>();
  /** A lost session can be replaced, but its device still counts against the limit of this run. */
  readonly #devices = new Set<string>();
  readonly #asked = new Map<string, Session>();
  /** Whom it asked by which way. A later search asks only those that are new there, or whose request was lost with a connection. */
  readonly #ways = { server: new Set<string>(), near: new Set<string>() };
  readonly #told: unknown[] = [];
  #root: string | undefined;
  #request: DigitRequest | undefined;
  #asking = 0;
  /** How many of them the server has not answered yet. */
  #atServer = 0;
  /** A local timeout or disconnect is not the server's reply. A later ask can still get one, until the server no longer names the device. */
  readonly #unanswered = new Set<string>();
  /** The devices that refused it and take digits for others all the same. */
  readonly #passing = new Set<string>();
  #complete = false;
  #shown: number | undefined;
  /** A typed search must still be fresh, even if its expiry timer hasn't run yet. */
  #search: { until: number; expire(): void } | undefined;
  /** The scanned device was reached and has not said yet that it holds the request. */
  #waits = false;
  #counted = false;
  #wrong = false;
  #right: One | undefined;
  #rightAt = 0;
  #refusals = new Set<string>();
  #wait: number | undefined;
  #timer: ReturnType<Timers['set']>;
  #over = false;
  #resolve!: (outcome: Right | Stop) => void;
  /** Comes once. After a `Right` everybody but that one has been told that it is over. */
  readonly outcome = new Promise<Right | Stop>((resolve) => { this.#resolve = resolve; });

  constructor(deps: Deps) {
    this.#deps = deps;
    this.#digits = deps.digits ?? newDigits();
    this.#code = 'code' in deps.to ? deps.to.code : undefined;
    this.#timer = deps.timers.set(() => this.#end({ stop: 'late' }, CODES.timeout), OPEN_MS);
  }

  /** What the screen shows, once a device was reached. */
  get shown(): { digits: string; until: number } | undefined {
    if (this.#shown === undefined || this.#over || (this.#search && this.#deps.clock.now() >= this.#search.until)) return undefined;
    return { digits: this.#digits, until: this.#shown + OPEN_MS };
  }
  get answered(): boolean { return !this.#atServer && !this.#unanswered.size; }
  get proved(): boolean { return this.#right !== undefined; }

  limitSearch(until: number, expire: () => void): void { this.#search = { until, expire }; }

  /** For work only, never a screen read: end an overdue search before acting on its digits. */
  inTime(now = this.#deps.clock.now()): boolean {
    if (this.#over) return false;
    // After a proof the wait for the other devices has its own timer.
    if (this.#right || !this.#search || now < this.#search.until) return true;
    this.#search.expire();
    return false;
  }

  /** Somebody answered for the number; `later`: in a search after the first. It comes back once every device asked now has answered. */
  async add({ person, near, ask }: Found, later = false): Promise<void> {
    if (this.#right || !this.inTime()) return;
    const devices = this.#code ? person.devices.filter(({ fp }) => fp === this.#code!.device) : person.devices;
    if (!devices.length) return;
    if (this.#root !== undefined && this.#root !== person.root) {
      if (!this.#code) this.#end({ stop: 'two-ids' }, CODES.cancelled);
      return;
    }
    this.#root = person.root;
    this.#request ??= new DigitRequest({ digits: this.#digits, root: person.root, key: this.#deps.key, ...(this.#code ? { scanned: this.#code.value } : {}) });
    const request = this.#request;
    const way = this.#ways[near ? 'near' : 'server'];
    const gone = !near && person.whole ? [...this.#unanswered].filter((pub) => !devices.some((device) => device.pub === pub)) : [];
    for (const pub of gone) this.#unanswered.delete(pub);
    const asks = Promise.all(devices.map((device) => {
      if (device.pub === this.#deps.key || (later && way.has(device.pub)) || (!this.#devices.has(device.pub) && this.#devices.size >= MOST)) return undefined;
      this.#devices.add(device.pub);
      way.add(device.pub);
      return this.#ask(request, device, ask, near);
    }));
    if (gone.length) this.#look(); // perhaps nobody is asked now who would look afterwards
    await asks;
  }

  /** Nobody else will be added: when none is left, it is over. */
  complete(): void { this.#complete = true; this.#look(); }

  cancel(code: string = CODES.cancelled): void { this.#end({ stop: 'late' }, code); }

  async #ask(request: DigitRequest, device: Device, ask: Found['ask'], near?: true): Promise<void> {
    this.#asking++;
    if (!near) this.#atServer++;
    let usable = false;
    try {
      let mine = this.#asked.get(device.pub);
      if (!mine) this.#asked.set(device.pub, mine = { message: request.to(device.pub), active: 0, moved: new Set() });
      mine.active++;
      const asked = await mine.message;
      const { e, cipher } = await openTalk(device.box);
      usable = true;
      const c = await sealJson(cipher, { v: VERSION, kind: this.#deps.kind, ask: asked.ask, ...(this.#deps.ask2 ? { ask2: this.#deps.ask2 } : {}) });
      if (!this.inTime()) return;
      const talk = await ask(device.fp, { e, c, ...(this.#code ? { scanned: true as const } : {}) });
      if (!near) this.#unanswered.delete(device.pub);
      if (this.#right || !this.inTime()) { talk.end(CODES.cancelled); return; }
      const one: One = { fp: device.fp, pub: device.pub, ...(near ? { near } : {}), asked, talk: new SealedTalk(talk, cipher) };
      this.#ones.add(one);
      this.#listen(one);
      if (!this.#ones.has(one)) return;
      if (this.#code && this.#shown === undefined && !this.#waits) {
        this.#waits = true;
        this.#time({ stop: 'scan' }, HERE_MS);
      }
    } catch (error) {
      const { code, wait } = ((error as { details?: unknown } | null)?.details ?? {}) as { code?: unknown; wait?: unknown };
      this.#refusals.add(typeof code === 'string' ? code : CODES.unavailable);
      if (!near) {
        // Nothing can be sealed to a box key that does not work: there is no reply to wait for.
        if (typeof code === 'string' || !usable) this.#unanswered.delete(device.pub);
        else this.#unanswered.add(device.pub);
      }
      if (UNHEARD.has(code)) this.#passing.add(device.pub);
      this.#lost(device.pub, near, code);
      if (typeof wait === 'number' && wait > 0) this.#wait = Math.max(this.#wait ?? 0, wait);
    } finally {
      this.#asking--;
      if (!near) this.#atServer--;
      this.#look();
    }
  }

  /** The digits, from now on for five minutes. */
  #show(): void {
    const now = this.#deps.clock.now();
    if (this.#shown !== undefined || this.#right || !this.inTime(now)) return;
    this.#shown = now;
    this.#time({ stop: 'late' }, OPEN_MS);
    this.#deps.changed();
  }

  #time(stop: Stop, ms: number): void {
    this.#deps.timers.clear(this.#timer);
    this.#timer = this.#deps.timers.set(() => this.#end(stop, CODES.timeout), ms);
  }

  #listen(one: One): void {
    one.talk.hear({
      word: async (word) => {
        if (word.t === 'here' && this.#code) this.#show(); // only a scan waits for this word
        else if (word.t === 'answer') await this.#check(one, word.answer);
        else if (word.t === 'declined' && (!this.#right || this.#right === one)) this.#end({ stop: 'declined' }, CODES.declined); // the other devices stop asking too
        else if (word.t === 'gone' && this.#right && this.#right !== one && !one.told) {
          one.told = true;
          if (Array.isArray(word.list) && word.list.length) this.#told.push(word.list);
          this.#others();
        }
      },
      end: (code) => this.#gone(one, code),
    });
  }

  async #check(one: One, answer: unknown): Promise<void> {
    if (one.proven || !this.inTime()) return;
    if (!this.#counted && 'number' in this.#deps.to) {
      this.#counted = true;
      if (!this.#deps.tries.wrong(this.#deps.to.number)) { this.#end({ stop: 'late' }, CODES.unavailable); return; }
    }
    let right: Awaited<ReturnType<Asked['check']>>;
    try { right = await one.asked.check(answer); } catch (error) {
      if (!(error instanceof NoMatch) || !this.inTime()) return; // it was over already
      this.#wrong = true;
      const soon = this.#shown === undefined || this.#deps.clock.now() - this.#shown < SOON_MS;
      this.#end({ stop: 'no-match', ...(soon ? { soon: true } : {}) }, CODES.noMatch);
      return;
    }
    if (!this.inTime()) return;
    one.proven = right.proven;
    if (this.#right) { this.#wrong = true; this.#end({ stop: 'no-match' }, CODES.noMatch); return; }
    one.talk.say({ t: 'end', end: right.end });
    one.talk.next(new CounterCipher(right.proven.send, right.proven.receive));
    this.#right = one;
    this.#rightAt = this.#deps.clock.now();
    this.#deps.timers.clear(this.#timer);
    this.#timer = this.#deps.timers.set(() => this.#take(), OTHERS_MS);
    if (!this.#code) for (const other of this.#ones) if (other !== one) { other.talk.expect(TOLD); other.talk.say({ t: 'gone', key: one.pub }); }
    this.#deps.changed();
    this.#others();
  }

  /** All others have answered or are gone. */
  #others(): void { if ([...this.#ones].every((one) => one === this.#right || one.told)) this.#take(); }

  #take(): void {
    const one = this.#right;
    if (!one?.proven || !this.#root || this.#over) return;
    const who = { root: this.#root, by: one.pub };
    if (this.#told.some((answer) => saysOut(answer, who, verify))) { this.#end({ stop: 'removed' }, CODES.cancelled); return; }
    this.#ones.delete(one); // it goes on; the rest hears that it is over
    this.#end({ ...who, at: this.#rightAt, proven: one.proven, talk: one.talk, told: this.#told }, CODES.done);
  }

  #gone(one: One, code: string | undefined): void {
    this.#ones.delete(one);
    if (this.#over) return;
    if (one === this.#right) {
      this.#end({ stop: code === CODES.noMatch ? 'no-match' : code === CODES.finished ? 'finished' : 'late' }, CODES.cancelled);
    } else if (this.#right) this.#others();
    else {
      if (code !== CODES.taken) this.#refusals.add(code ?? CODES.unavailable);
      if (one.near && code === CODES.full) this.#passing.add(one.pub);
      this.#lost(one.pub, one.near, code);
      this.#look();
    }
  }

  /** A request that ended with its connection, not by a word about it: a later search may ask that device anew. */
  #lost(pub: string, near: true | undefined, code: unknown): void {
    const way = near ? 'near' : 'server';
    if (code === undefined || code === CODES.unavailable) this.#ways[way].delete(pub);
    const session = this.#asked.get(pub);
    if (!session) return;
    if (code === CODES.taken) session.moved.add(way);
    if (--session.active) return; // still held by another way, or waiting to hear from it
    // A handover isn't a refusal. Once neither way carries this request, either may find the same desk again.
    for (const previous of session.moved) this.#ways[previous].delete(pub);
    this.#asked.delete(pub); // a new session, because the desk takes no request twice
  }

  /** A typed number: whether the digits show by now, or may not stand any more. */
  #typed(): void {
    if (this.#code || this.#over || this.#right || (this.#shown === undefined && this.#atServer)) return;
    const held = new Set([...this.#ones].map(({ pub }) => pub));
    if ([...this.#passing].every((pub) => held.has(pub))) { if (held.size && this.answered) this.#show(); }
    else if (this.#shown !== undefined || (this.#complete && !this.#asking)) this.#end(this.#why(), CODES.cancelled);
  }

  /** Whether somebody is left who could prove anything. */
  #look(): void {
    if (!this.inTime()) return;
    this.#typed();
    if (this.#over || this.#right || !this.#complete || this.#asking || this.#ones.size) return;
    this.#end(this.#why(), CODES.cancelled);
  }

  #why(): Stop {
    const said = (...codes: string[]) => codes.some((code) => this.#refusals.has(code));
    if (said(CODES.blocked, CODES.rateLimited)) return { stop: 'busy', again: this.#deps.clock.now() + (this.#wait ?? 60) * 1_000 };
    return { stop: said(CODES.full, CODES.sameAddress) ? 'full' : said(CODES.oldApp, CODES.updateRequired) ? 'old-app' : said(CODES.timeout, CODES.noMatch) ? 'late' : this.#code && this.#refusals.size ? 'scan' : 'nobody' };
  }

  #end(outcome: Right | Stop, code: string): void {
    if (this.#over) return;
    this.#over = true;
    this.#deps.timers.clear(this.#timer);
    this.#request?.close();
    // One right proof and none wrong: the count is taken back, whatever became of it.
    if (this.#counted && this.#right && !this.#wrong && 'number' in this.#deps.to) this.#deps.tries.right(this.#deps.to.number);
    for (const { talk } of this.#ones) talk.end(code);
    this.#ones.clear();
    this.#resolve(outcome);
  }
}
