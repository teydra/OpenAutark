// One request of a new device (My ID, joining): the same two digits asked of every device that answers for the number, by the
// server and on the own network together, until exactly one of them has proved that the person typed them there.
// - The first wrong proof ends it for all of them, so a hundred cheats have one guess together. It is counted on the disk before
//   the proof is looked at (tries.ts).
// - Two right proofs: one of them guessed, and nobody can say which. Neither is taken.
// - Two My IDs behind one number: no digits, nobody is taken. A scanned code names its device, so there this cannot happen.
// - After a scan the digits show only once that device itself said that it holds the request (`here`). Whoever carries the words can
//   say so too and hold it back; the person would then type the digits against somebody else's request.
// - Before the one that proved it is taken, all others are asked whether it was removed.
// Owns: whom it asks, the digits, what ends it. Never: how a device is found (run.ts), the list, what comes after the proof.

import { ASK_INFO, CounterCipher, DigitRequest, newDigits, NoMatch, sealJson, toBox, type Asked, type Proven } from '../../../shared/link/index.ts';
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
import { CODES, HERE_MS, OPEN_MS, OTHERS_MS, VERSION } from './words.ts';

export interface First { e: string; c: string; scanned?: true }
/** Somebody who has the number, checked (relay-wire.ts personIn), and the way to ask one of their devices. */
export interface Found { person: RelayPerson; ask(fp: string, first: First): Promise<Talk> }
export interface Stop { stop: JoinStop; soon?: true; again?: number }
/** `told`: what the others answered about it, for the list (speaker.ts joined). */
export interface Right { root: string; by: string; proven: Proven; talk: SealedTalk; told: unknown[] }

/** The server names eight at most; the own network may add those that are not at the server. */
const MOST = 16;
/** Nobody types two digits this fast: whoever was wrong already did not see them. */
const SOON_MS = 3_000;

interface One { fp: string; pub: string; asked: Asked; talk: SealedTalk; proven?: Proven; told?: true }
type Device = RelayPerson['devices'][number];

interface Deps {
  to: { number: string } | { code: ScanCode };
  /** The key this device joins with. */
  key: string;
  kind: MyDeviceKind;
  tries: Tries;
  clock: Clock;
  timers: Timers;
  changed(): void;
}

export class Request {
  readonly #deps: Deps;
  readonly #digits = newDigits();
  readonly #code: ScanCode | undefined;
  readonly #ones = new Set<One>();
  readonly #asked = new Map<string, Promise<Asked>>();
  readonly #told: unknown[] = [];
  #root: string | undefined;
  #request: DigitRequest | undefined;
  #asking = 0;
  #count = 0;
  #complete = false;
  #shown: number | undefined;
  /** The scanned device was reached and has not said yet that it holds the request. */
  #waits = false;
  #counted = false;
  #wrong = false;
  #right: One | undefined;
  #refusals = new Set<string>();
  #wait: number | undefined;
  #timer: ReturnType<Timers['set']>;
  #over = false;
  #resolve!: (outcome: Right | Stop) => void;
  /** Comes once. After a `Right` everybody but that one has been told that it is over. */
  readonly outcome = new Promise<Right | Stop>((resolve) => { this.#resolve = resolve; });

  constructor(deps: Deps) {
    this.#deps = deps;
    this.#code = 'code' in deps.to ? deps.to.code : undefined;
    this.#timer = deps.timers.set(() => this.#end({ stop: 'late' }, CODES.timeout), OPEN_MS);
  }

  /** What the screen shows, once a device was reached. */
  get shown(): { digits: string; until: number } | undefined { return this.#shown === undefined || this.#over ? undefined : { digits: this.#digits, until: this.#shown + OPEN_MS }; }
  get proved(): boolean { return this.#right !== undefined; }

  /** Somebody answered for the number. */
  add({ person, ask }: Found): void {
    if (this.#over || this.#right) return;
    const devices = this.#code ? person.devices.filter(({ fp }) => fp === this.#code!.device) : person.devices;
    if (!devices.length) return;
    if (this.#root !== undefined && this.#root !== person.root) {
      if (!this.#code) this.#end({ stop: 'two-ids' }, CODES.cancelled);
      return;
    }
    this.#root = person.root;
    this.#request ??= new DigitRequest({ digits: this.#digits, root: person.root, key: this.#deps.key, ...(this.#code ? { scanned: this.#code.value } : {}) });
    for (const device of devices) if (device.pub !== this.#deps.key && this.#count < MOST) { this.#count++; void this.#ask(this.#request, device, ask); }
  }

  /** Nobody else will be added: when none is left, it is over. */
  complete(): void { this.#complete = true; this.#look(); }

  cancel(code: string = CODES.cancelled): void { this.#end({ stop: 'late' }, code); }

  async #ask(request: DigitRequest, device: Device, ask: Found['ask']): Promise<void> {
    this.#asking++;
    try {
      let mine = this.#asked.get(device.pub);
      if (!mine) this.#asked.set(device.pub, mine = request.to(device.pub)); // one session, also when two ways lead there: it knows it as one request
      const asked = await mine;
      const { e, cipher } = await toBox(device.box, ASK_INFO);
      const c = await sealJson(cipher, { v: VERSION, kind: this.#deps.kind, ask: asked.ask });
      if (this.#over) return;
      const talk = await ask(device.fp, { e, c, ...(this.#code ? { scanned: true as const } : {}) });
      if (this.#over || this.#right) { talk.end(CODES.cancelled); return; }
      const one: One = { fp: device.fp, pub: device.pub, asked, talk: new SealedTalk(talk, cipher) };
      this.#ones.add(one);
      this.#listen(one);
      if (!this.#ones.has(one)) return;
      if (!this.#code) this.#show();
      else if (this.#shown === undefined && !this.#waits) {
        this.#waits = true;
        this.#time({ stop: 'scan' }, HERE_MS);
      }
    } catch (error) {
      const { code, wait } = ((error as { details?: unknown } | null)?.details ?? {}) as { code?: unknown; wait?: unknown };
      this.#refusals.add(typeof code === 'string' ? code : CODES.unavailable);
      if (typeof wait === 'number' && wait > 0) this.#wait = Math.max(this.#wait ?? 0, wait);
    } finally {
      this.#asking--;
      this.#look();
    }
  }

  /** The digits, from now on for five minutes. */
  #show(): void {
    if (this.#shown !== undefined || this.#right || this.#over) return;
    this.#shown = this.#deps.clock.now();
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
        if (word.t === 'here') this.#show(); // a typed number shows them already
        else if (word.t === 'answer') await this.#check(one, word.answer);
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
    if (this.#over || one.proven) return;
    if (!this.#counted && 'number' in this.#deps.to) {
      this.#counted = true;
      if (!this.#deps.tries.wrong(this.#deps.to.number)) { this.#end({ stop: 'late' }, CODES.unavailable); return; }
    }
    let right: Awaited<ReturnType<Asked['check']>>;
    try { right = await one.asked.check(answer); } catch (error) {
      if (!(error instanceof NoMatch)) return; // it was over already
      this.#wrong = true;
      const soon = this.#shown === undefined || this.#deps.clock.now() - this.#shown < SOON_MS;
      this.#end({ stop: 'no-match', ...(soon ? { soon: true } : {}) }, CODES.noMatch);
      return;
    }
    if (this.#over) return;
    one.proven = right.proven;
    if (this.#right) { this.#wrong = true; this.#end({ stop: 'no-match' }, CODES.noMatch); return; }
    one.talk.say({ t: 'end', end: right.end });
    one.talk.next(new CounterCipher(right.proven.send, right.proven.receive));
    this.#right = one;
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
    this.#end({ ...who, proven: one.proven, talk: one.talk, told: this.#told }, CODES.done);
  }

  #gone(one: One, code: string | undefined): void {
    this.#ones.delete(one);
    if (this.#over) return;
    if (one === this.#right) {
      this.#end({ stop: code === CODES.noMatch ? 'no-match' : code === CODES.declined ? 'declined' : code === CODES.finished ? 'finished' : 'late' }, CODES.cancelled);
    } else if (this.#right) this.#others();
    else if (code === CODES.declined) this.#end({ stop: 'declined' }, CODES.declined); // the person said no: the other devices stop asking too
    else {
      if (code !== CODES.taken) this.#refusals.add(code ?? CODES.unavailable);
      this.#look();
    }
  }

  /** Nobody is left who could prove anything: why. */
  #look(): void {
    if (this.#over || this.#right || !this.#complete || this.#asking || this.#ones.size) return;
    const said = (...codes: string[]) => codes.some((code) => this.#refusals.has(code));
    if (said('blocked', 'rate_limited')) this.#end({ stop: 'busy', again: this.#deps.clock.now() + (this.#wait ?? 60) * 1_000 }, CODES.cancelled);
    else this.#end({ stop: said(CODES.full) ? 'full' : said(CODES.oldApp) ? 'old-app' : said(CODES.timeout, CODES.noMatch) ? 'late' : this.#code && this.#refusals.size ? 'scan' : 'nobody' }, CODES.cancelled);
  }

  #end(outcome: Right | Stop, code: string): void {
    if (this.#over) return;
    this.#over = true;
    this.#deps.timers.clear(this.#timer);
    this.#request?.close();
    // One right proof and none wrong: that was no guess, whatever became of it.
    if (this.#counted && this.#right && !this.#wrong && 'number' in this.#deps.to) this.#deps.tries.right(this.#deps.to.number);
    for (const { talk } of this.#ones) talk.end(code);
    this.#ones.clear();
    this.#resolve(outcome);
  }
}
