// The desk of a device that is already in (My ID, joining): it hears the requests of new devices, holds a few of them, and tries the
// two digits the person types here. Whoever gets past it has every company of that person.
// - Three places: two for requests through the server, one for the own network. A newer request never pushes an older one out.
//   The server counts too, but a server broken into would pass a hundred and have a hundred guesses for one entry.
// - When one was refused, the refused one may be the person's own. Digits are then tried only against the own network's request.
// - A request that proves it read this screen's code has a place of its own and hears at once that it is held. Until its five minutes
//   are over or somebody came in, digits are tried against a scan alone, also when it is gone: whoever carries it may have cut it off.
// - One entry is one guess for everybody it was tried against, and closes them all. Two right proofs: nobody comes in.
// - Three requests that came to nothing, and it no longer rings until somebody came in or the person opens the code.
// Before the proof nothing a stranger wrote is shown: only pc or phone. Owns: places, entries, the code's value.
// Never: the list (speaker.ts), who carries the words, a screen, a notification.

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { ASK_INFO, CounterCipher, fromSender, hearAsk, openJson, SCAN_BYTES, type Box, type HeardAsk, type Proven } from '../../../shared/link/index.ts';
import type { MyDeviceKind } from '../../../shared/model/my-id.ts';
import { isKey, isSig, MAX_LINKS, type Add, type ScanCode } from '../../../shared/person/index.ts';
import { signedBy } from '../../../shared/person/keys.ts';
import type { Clock } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import type { Talk } from '../../devices/rendezvous/talk.ts';
import { entryId } from '../line.ts';
import { cardOf, type Card } from '../notes.ts';
import { verify } from '../own.ts';
import type { Speaker } from '../speaker.ts';
import type { PersonStore } from '../store.ts';
import { Rate } from './rate.ts';
import { isWord, SealedTalk, type Word } from './sealed.ts';
import { goneOf } from './told.ts';
import { MISSED, type Tries } from './tries.ts';
import { againText, CODES, isKind, JOIN_MS, OPEN_MS, OTHERS_MS, VERSION, WAY } from './words.ts';

export interface DeskState { count: number; kind: MyDeviceKind | 'both'; until: number; scanned?: true; full?: true; quiet?: true }
export type Entered = { ok: true; key: string; entry: string; name?: string; kind: MyDeviceKind } | { no: 'no-match' | 'two' | 'full' | 'none' | 'scan' };
/** `address`: who sent it, on the own network; the server counts addresses itself and names none. */
export interface Knocked { talk: Talk; e: string; c: string; address?: string }

export interface DeskDeps {
  speaker: Pick<Speaker, 'letIn' | 'give' | 'trusts' | 'meet'>;
  store: Pick<PersonStore, 'look'>;
  tries: Tries;
  clock: Clock;
  timers: Timers;
  /** The box this device signed for its session at the server; the own network uses the same one. */
  box(): Promise<Box>;
  card(): Card;
  /** What the code says beside its value; undefined: there is no number yet. */
  place(): Omit<ScanCode, 'value'> | undefined;
  /** `met`: a device that was let in while this one was off stands in the list now. */
  events: { changed(): void; ring(kind: MyDeviceKind): void; came(add: Add, card: Card | undefined, kind: MyDeviceKind): void; met(key: string): void };
}

type Place = 'server' | 'near' | 'scan';
interface Held {
  id: string;
  place: Place;
  heard: HeardAsk;
  talk: SealedTalk;
  kind: MyDeviceKind;
  until: number;
  address?: string;
  timer?: ReturnType<Timers['set']>;
  /** Digits were typed against it. */
  tried?: true;
  /** Our proof went out to it: from here on it has had its guess. */
  answered?: true;
  asked?: true;
  finish?: (end: unknown) => Promise<Proven>;
  proven?: Proven;
  /** The next step of the other side came, or it is gone. */
  moved(): void;
  join?: Word;
  over?: true;
}

const PLACES: Record<Place, number> = { server: 2, near: 1, scan: 1 };
/** How long the code's value counts after its view was closed. */
const CODE_MS = 5 * 60_000;
const SEEN = 4_096;
const WAITING = 32;
const AGAIN_A_MINUTE = 30;
/** Keys that stand nowhere in the list and show a way: each costs up to 64 signatures. */
const WAYS_A_MINUTE = 10;
const LISTS_A_MINUTE = 60;

export class Desk {
  readonly #deps: DeskDeps;
  #held: Held[] = [];
  #full = false;
  #wrong = 0;
  #code: { value: Uint8Array; timer?: ReturnType<Timers['set']> } | undefined;
  /** Runs while digits count for a scan alone. Opening the code again does not end it: the new device may still show digits. */
  #scanned: ReturnType<Timers['set']> | undefined;
  readonly #seen = new Set<string>();
  /** Keys whose request came to nothing here; one of them in the list means the person used another of their devices. */
  readonly #missed = new Set<string>();
  readonly #rate: Rate;
  #line: Promise<unknown> = Promise.resolve();
  #waiting = 0;
  #entry: Promise<unknown> = Promise.resolve();
  #stopped = false;

  constructor(deps: DeskDeps) { this.#deps = deps; this.#rate = new Rate(deps.clock); }

  // ---------------------------------------------------------------- what the screens show and the person does

  state(): DeskState | undefined {
    const scan = this.#held.filter(({ place }) => place === 'scan');
    const shown = scan.length ? scan : this.#held;
    const [first] = shown;
    if (!first) return undefined;
    return {
      count: shown.length,
      kind: shown.every(({ kind }) => kind === first.kind) ? first.kind : 'both',
      until: Math.max(...shown.map(({ until }) => until)),
      ...(scan.length ? { scanned: true } : this.#full ? { full: true } : {}),
      ...(this.quiet ? { quiet: true } : {}),
    };
  }

  /** Too many requests came to nothing: new ones are held, but nothing rings. */
  get quiet(): boolean { return this.#deps.tries.quiet; }

  /** The person typed two digits. One entry at a time; it takes a few seconds. */
  enter(digits: string): Promise<Entered> {
    const run = this.#entry.then(() => this.#enter(digits));
    this.#entry = run.catch(() => undefined);
    return run;
  }

  /** The person says no, to all of them: which one is a stranger's cannot be told. */
  async decline(): Promise<void> {
    if (!this.#held.length) return;
    this.#deps.tries.miss();
    for (const one of [...this.#held]) this.#drop(one, CODES.declined);
  }

  /** The code is on the screen: a new value each time. The person is there, so it rings again. */
  openCode(): ScanCode {
    const place = this.#deps.place();
    if (!place) throw new WorkforceError('unavailable', 'My ID has no number yet. Connect to the internet first.');
    this.#forgetCode();
    const value = new Uint8Array(randomBytes(SCAN_BYTES));
    this.#code = { value };
    this.#wrong = 0;
    const { quiet } = this;
    this.#deps.tries.loud();
    if (quiet) this.#deps.events.changed(); // told only then: a screen that asks again at every change would ask for ever
    return { ...place, value: value.slice() };
  }

  codeClosed(): void {
    const code = this.#code;
    if (code && !code.timer) code.timer = this.#deps.timers.set(() => { if (this.#code === code) this.#code = undefined; }, CODE_MS);
  }

  stop(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#forgetCode();
    this.#forgetScan();
    for (const one of [...this.#held]) this.#drop(one, CODES.unavailable);
  }

  // ---------------------------------------------------------------- what the ways bring

  /** The server refused a request because this device holds as many as it may. In turn, after the requests that came before it. */
  full(): void { this.#inTurn(async () => { this.#refused(); }); }

  hear(knock: Knocked): void {
    if (this.#stopped) { knock.talk.end(CODES.unavailable); return; }
    if (this.#waiting >= WAITING) { knock.talk.end(CODES.full); this.full(); return; }
    this.#waiting++;
    this.#inTurn(async () => {
      this.#waiting--;
      try { await this.#hear(knock); } catch { knock.talk.end(CODES.unavailable); }
    });
  }

  /** The list changed: somebody whose request came to nothing here may have come in through another device. */
  listed(): void {
    for (const key of [...this.#missed, ...this.#held.map(({ heard }) => heard.key)]) {
      if (!this.#deps.speaker.trusts(key)) continue;
      this.#missed.clear();
      this.#deps.tries.loud();
      this.#deps.events.changed();
      return;
    }
  }

  async #hear({ talk, e, c, address }: Knocked): Promise<void> {
    if (this.#stopped || talk.over) { talk.end(CODES.unavailable); return; }
    const cipher = await fromSender(await this.#deps.box(), e, ASK_INFO);
    const first = cipher && await openJson(cipher, c);
    if (!cipher || !isWord(first)) { talk.end(CODES.unavailable); return; }
    const sealed = new SealedTalk(talk, cipher);
    if (first.v !== VERSION) { sealed.end(CODES.oldApp); return; }
    if (first.again !== undefined) { this.#again(sealed, first.again, e); return; }
    const { me, root } = this.#deps.store.look();
    if (!isKind(first.kind) || !isWord(first.ask) || !me || !root) { sealed.end(CODES.unavailable); return; }
    const { key, y } = first.ask;
    const request = String(first.ask.request);
    const id = `${String(key)}|${request}|${String(y)}`;
    const same = this.#held.find((one) => one.id === id);
    if (same) { this.#other(same, sealed, address); return; }
    const heard = await hearAsk(first.ask, { root, key: me, ...(this.#code ? { scanned: this.#code.value } : {}) });
    // A mark that does not hold is dropped without a word: nobody learns that a code is open here.
    if (!heard || this.#stopped || talk.over || this.#seen.has(request) || this.#deps.speaker.trusts(heard.key)) { sealed.end(CODES.unavailable); return; }
    const place: Place = heard.scanned ? 'scan' : address === undefined ? 'server' : 'near';
    const there = this.#held.filter((one) => one.place === place);
    if (there.length >= PLACES[place]) {
      sealed.end(CODES.full);
      if (place !== 'scan' && !(address !== undefined && there.some((one) => one.address === address))) this.#refused();
      return;
    }
    if (this.#seen.size >= SEEN) this.#seen.delete(this.#seen.values().next().value!);
    this.#seen.add(request);
    const one: Held = { id, place, heard, talk: sealed, kind: first.kind, until: this.#deps.clock.now() + OPEN_MS, moved: () => {}, ...(address === undefined ? {} : { address }) };
    one.timer = this.#deps.timers.set(() => this.#miss(one, CODES.timeout), OPEN_MS);
    const rings = !this.quiet;
    this.#held.push(one);
    this.#listen(one);
    if (heard.scanned) {
      this.#forgetScan();
      this.#scanned = this.#deps.timers.set(() => { this.#scanned = undefined; }, OPEN_MS);
      sealed.say({ t: 'here' });
    }
    this.#deps.events.changed();
    if (rings && this.#held.includes(one)) this.#deps.events.ring(one.kind);
  }

  /** The same request by the other way: on the own network it can still be tried when strangers have taken the server's places. */
  #other(one: Held, sealed: SealedTalk, address: string | undefined): void {
    if (one.place !== 'server' || one.tried || address === undefined || this.#held.some(({ place }) => place === 'near')) { sealed.end(CODES.taken); return; }
    const before = one.talk;
    one.place = 'near';
    one.address = address;
    one.talk = sealed;
    before.end(CODES.taken);
    this.#listen(one);
    this.#deps.events.changed();
  }

  /**
   * A device that was let in asks for the list: it never got it, or this one was off when it came in. It has proved its key, and
   * no more is needed: what it gets is what a line would bring it. It takes no place and rings nowhere.
   */
  #again(talk: SealedTalk, asked: unknown, e: string): void {
    const { speaker, store, events } = this.#deps;
    const { me, root } = store.look();
    const { key, sig } = isWord(asked) ? asked : {} as Word;
    if (!me || !root || !isKey(key) || !isSig(sig) || !this.#rate.take(speaker.trusts(key) ? 'again' : 'strange', AGAIN_A_MINUTE)
      || !signedBy(verify, key, againText(root, me, key, e), sig)) { talk.end(CODES.unavailable); return; }
    const say = (given: ReturnType<Speaker['give']>) => {
      if (given && 'list' in given) talk.say({ t: 'list', list: given.list, card: this.#deps.card() });
      else talk.say(given ? { t: 'notice', notice: given.notice } : { t: 'unknown' }); // sealed: the server cannot say it in our name
    };
    const known = speaker.give(key);
    say(known);
    if (known) { this.#endLater(talk); return; }
    talk.expect(WAY);
    const timer = this.#deps.timers.set(() => talk.end(CODES.timeout), JOIN_MS);
    talk.hear({
      word: (word) => {
        this.#deps.timers.clear(timer);
        if (word.t !== 'way' || this.#stopped || !this.#rate.take('way', WAYS_A_MINUTE)) { talk.end(CODES.unavailable); return; }
        const given = speaker.meet(key, word.way);
        say(given);
        this.#endLater(talk);
        if (given && 'list' in given) events.met(key);
      },
      end: () => this.#deps.timers.clear(timer),
    });
  }

  #listen(one: Held): void {
    const { talk } = one;
    talk.hear({
      word: async (word) => {
        if (one.talk !== talk || one.over) return;
        if (word.t === 'gone' && !one.asked) {
          one.asked = true;
          const { list } = this.#deps.store.look();
          talk.say({ t: 'gone', list: list && isKey(word.key) && this.#rate.take('gone', LISTS_A_MINUTE) ? goneOf(list, word.key) : [] });
        } else if (word.t === 'end' && one.finish) {
          const { finish } = one;
          delete one.finish;
          let proven: Proven;
          try { proven = await finish(word.end); } catch { this.#drop(one, CODES.noMatch); return; }
          if (one.over) return;
          one.proven = proven;
          talk.next(new CounterCipher(proven.send, proven.receive));
          one.moved();
        } else if (word.t === 'join' && one.proven && !one.join) {
          one.join = word;
          one.moved();
        } else this.#miss(one, CODES.unavailable);
      },
      end: () => { if (one.talk === talk) this.#miss(one); },
    });
  }

  // ---------------------------------------------------------------- the digits

  async #enter(digits: string): Promise<Entered> {
    if (!/^[0-9]{2}$/.test(digits)) throw new WorkforceError('bad_request', 'Type the two digits the new device shows.');
    this.#here();
    const open = this.#held.filter((one) => !one.tried);
    if (!open.length) return { no: 'none' };
    const scan = open.filter(({ place }) => place === 'scan');
    if (!scan.length && this.#scanned !== undefined) return { no: 'scan' }; // no try and no wrong entry
    const tried = scan.length ? scan : this.#full ? open.filter(({ place }) => place === 'near') : open;
    if (!tried.length) return { no: 'full' };
    // Written down first, so that switching this device off in between is no way to a free guess.
    if (!this.#deps.tries.miss()) throw new WorkforceError('unavailable', 'This device could not write to its disk. Try again.');
    for (const one of tried) one.tried = true;
    await Promise.all(tried.map((one) => this.#answer(one, digits)));
    const answered = tried.filter((one) => one.answered);
    if (!answered.length) {
      this.#deps.tries.unmiss(); // none of them could be answered at all: that was no entry
      this.#here();
      return { no: 'none' };
    }
    await this.#until(OTHERS_MS, answered, () => answered.every((one) => one.over || one.proven));
    const right = () => answered.filter((one) => one.proven && !one.over);
    const [one, two] = right();
    if (!one || two) return this.#none(answered, two ? 'two' : 'no-match');
    // It asks the others whether this device was removed; a second right proof that comes meanwhile still counts.
    await this.#until(JOIN_MS, answered, () => right().length !== 1 || one.join !== undefined);
    if (right().length > 1) return this.#none(answered, 'two');
    if (!one.join || one.over || !one.proven) return this.#none(answered, 'no-match');
    return this.#letIn(one, one.proven, one.join, answered);
  }

  async #answer(one: Held, digits: string): Promise<void> {
    if (one.timer !== undefined) this.#deps.timers.clear(one.timer);
    delete one.timer;
    try {
      const { answer, finish } = await one.heard.answer(digits);
      if (one.over) return;
      one.finish = finish;
      one.answered = true;
      one.talk.say({ t: 'answer', answer });
    } catch { this.#drop(one, CODES.unavailable); } // a point nobody honest sends: it is gone and gives its place back
  }

  #letIn(one: Held, proven: Proven, join: Word, tried: Held[]): Entered {
    this.#here();
    let add: ReturnType<Speaker['letIn']>;
    try { add = isSig(join.sig) ? this.#deps.speaker.letIn({ key: proven.peer, join: proven.join, sig: join.sig }) : 'refused'; } catch (error) {
      for (const each of tried) this.#drop(each, CODES.unavailable); // the record cannot be written at the moment
      throw error;
    }
    if (typeof add === 'string') {
      const finished = add === 'full';
      for (const each of tried) this.#drop(each, finished ? CODES.finished : CODES.noMatch);
      if (add === 'deep') throw new WorkforceError('conflict', 'This device can let in no more devices. Type the digits on another one of yours.');
      if (finished) throw new WorkforceError('conflict', 'This My ID holds as many devices as it can.');
      return { no: 'no-match' };
    }
    const card = cardOf(join.card);
    this.#endLater(one.talk);
    one.talk.say({ t: 'list', list: (this.#deps.speaker.give(proven.peer) as { list: unknown }).list, card: this.#deps.card() });
    this.#close(one);
    for (const each of tried) this.#drop(each, CODES.noMatch);
    this.#deps.tries.loud();
    this.#missed.clear();
    this.#wrong = 0;
    this.#forgetCode();
    this.#forgetScan();
    this.#deps.events.came(add, card, one.kind);
    this.#deps.events.changed();
    return { ok: true, key: proven.peer, entry: entryId(add), kind: card?.kind ?? one.kind, ...(card ? { name: card.name } : {}) };
  }

  /** Nobody comes in, and all of them are closed. The person has to start again on the new device. */
  #none(tried: Held[], no: 'two' | 'no-match'): Entered {
    for (const one of tried) { this.#missed.add(one.heard.key); this.#drop(one, CODES.noMatch); }
    this.#here();
    this.#wrong++;
    this.#deps.events.changed();
    return { no: no === 'no-match' && this.#wrong >= MISSED ? 'scan' : no };
  }

  // ---------------------------------------------------------------- one request

  /** The other side ends it once it has the list; it is not waited for longer than that. */
  #endLater(talk: SealedTalk): void {
    const timer = this.#deps.timers.set(() => talk.end(CODES.done), JOIN_MS);
    talk.hear({ word: () => {}, end: () => this.#deps.timers.clear(timer) });
  }

  /** It came to nothing. One that digits were tried against was counted with those. */
  #miss(one: Held, code?: string): void {
    if (one.over) return;
    if (!one.tried) { this.#deps.tries.miss(); this.#missed.add(one.heard.key); }
    this.#drop(one, code);
  }

  #drop(one: Held, code?: string): void {
    if (one.over) return;
    this.#close(one);
    one.talk.end(code);
    this.#deps.events.changed();
  }

  #close(one: Held): void {
    one.over = true;
    one.heard.close();
    if (one.timer !== undefined) this.#deps.timers.clear(one.timer);
    this.#held = this.#held.filter((each) => each !== one);
    if (!this.#held.length) this.#full = false;
    while (this.#missed.size > MAX_LINKS) this.#missed.delete(this.#missed.values().next().value!);
    one.moved();
  }

  /** Only while it holds one: without any, there is nothing the digits could be tried against by mistake. */
  #refused(): void {
    if (this.#full || !this.#held.some(({ place }) => place !== 'scan')) return;
    this.#full = true;
    this.#deps.events.changed();
  }

  #forgetCode(): void {
    if (this.#code?.timer !== undefined) this.#deps.timers.clear(this.#code.timer);
    this.#code = undefined;
  }

  #forgetScan(): void {
    if (this.#scanned !== undefined) this.#deps.timers.clear(this.#scanned);
    this.#scanned = undefined;
  }

  #here(): void { if (this.#stopped) throw new WorkforceError('conflict', 'Another part of Autark speaks for this device now. Try again.'); }

  #inTurn(work: () => Promise<void>): void { this.#line = this.#line.then(work).catch(() => undefined); }

  /** Until `done`, or the time is over. */
  #until(ms: number, ones: Held[], done: () => boolean): Promise<void> {
    return new Promise((resolve) => {
      const end = () => { this.#deps.timers.clear(timer); for (const one of ones) one.moved = () => {}; resolve(); };
      const timer = this.#deps.timers.set(end, ms);
      const look = () => { if (done()) end(); };
      for (const one of ones) one.moved = look;
      look();
    });
  }
}
