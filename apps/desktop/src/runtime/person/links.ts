// The lines from this device to the person's other ones (My ID, 23.12.2026): one for each it keeps in touch with (whom.ts),
// opened over whatever way there is (`Way`: the own network, the meeting server) and opened again when it broke.
// A key that is none of these gets no line, whatever it says: it is refused in the handshake, before a single message, and so is
// a device this one has not heard of yet. That one is heard of from the device that let it in.
// One that makes too much work gets no line for a while, whoever would open it (patience.ts). What is said on the lines, and what
// is told on them, goes one thing after the other (turns.ts). Refusing somebody reads nothing from the disk: whom this device
// knows is kept for SEEN_MS, and read anew at each change.
// A device that is out ends all of them, one to a device that is in only when that one has its last word (`end`). The line to one
// that left by itself stands until that one closes it: only so it hears for sure that its leaving is known here (`#reach`).
// Owns: these lines, and when to try again. Never: what is said on them (line.ts), how a way finds the other device.

import type { Timers } from '../devices/mesh.ts';
import { acceptSecure, connectSecure, type SecureChannel, type SocketLike } from '../devices/channel.ts';
import type { PersonWire } from '../devices/person-setup.ts';
import { noticeFor, standingOf } from '../../shared/person/index.ts';
import { b64url, fromB64url } from '../devices/keys.ts';
import { Knocks, type From } from './knocks.ts';
import { Line, type LineDeps } from './line.ts';
import type { Look } from './look.ts';
import { Kinds, Talk, type Answered, type News } from './talk.ts';
import { Account, HEAVY, OPENING, Patience, type Purse } from './patience.ts';
import { Turns } from './turns.ts';
import { MOST, whomOf, type Pin, type Whom } from './whom.ts';

/** Undefined: the device cannot be reached this way now. */
export interface Way {
  (fp: string): Promise<SocketLike> | undefined;
  /** Whether there is anybody to reach. Said each time the lines are looked at, including when the last one went. */
  needed?(hasPeers: boolean): void;
  /** Stop opening lines, without touching any line that has proved its key. */
  stopOpening?(): void;
}

const FIRST_MS = 2_000;
const LONGEST_MS = 60_000;
const LEFT_MS = 60 * LONGEST_MS;
/** Two lines opened at each other at the same moment. */
const SAME_MOMENT_MS = 10_000;
const SEEN_MS = 1_000;
/** So long a line with the last word on it waits for the other side to close it. */
export const LAST_MS = 10_000;
export { KNOCKS, type From } from './knocks.ts';
export { HEAVY } from './patience.ts';
/** A new place wakes its own device, at most so often: this many at once, then one each PLACE_MS. Each device has its own account. */
export const PLACES = 3;
export const PLACE_MS = 60_000;
/** The turn of this device itself, beside those of the others. */
const OWN = '';

export interface LinksDeps extends Omit<LineDeps, 'further'> {
  ways: Way[];
  timers: Timers;
  sign(data: Uint8Array): Uint8Array;
  /** Others are its pins now though the list is the same (whom.ts): the meeting server has to hear it. */
  others(): void;
  /** Who deals with the messages of further kinds; absent: nobody. */
  kinds?: Kinds;
}

/** `ends`: the other device left by itself, and its line may stand no longer than this. */
interface Open { line: Line; pin: Pin; mine: boolean; at: number; ends?: ReturnType<Timers['set']> }

export class Links {
  readonly #deps: LinksDeps;
  readonly #lines = new Map<string, Open>();
  readonly #trying = new Set<string>();
  /** A wire belongs here until proof, then to its line. */
  readonly #setup = new Set<SocketLike>();
  /** `out`: whether the device was out when the rest began. A removal ends the rest, because the device has to hear it. */
  readonly #rests = new Map<string, { timer: ReturnType<Timers['set']>; out: boolean }>();
  /** How long the last rest before a try was; a line that stands ends the count. */
  readonly #waited = new Map<string, number>();
  readonly #patience: Patience;
  readonly #knocks: Knocks;
  readonly #places = new Map<string, Account>();
  readonly #turns: Turns;
  readonly #talk: Talk;
  /** What waits for its turn already and need not wait twice. */
  readonly #due = new Set<Line | typeof OWN>();
  #seen: { whom: Whom; at: number } | undefined;
  #next: ReturnType<Timers['set']> | undefined;
  #stopped = false;
  /** Called once when the last line is gone (`end`). */
  #done: (() => void) | undefined;

  constructor(deps: LinksDeps) {
    this.#deps = deps;
    const now = () => deps.clock.now();
    this.#patience = new Patience(now);
    this.#knocks = new Knocks(now);
    this.#turns = new Turns(deps.timers, now);
    this.#talk = new Talk({
      kinds: deps.kinds ?? new Kinds(), clock: deps.clock, timers: deps.timers, line: (key) => this.#lines.get(key)?.line,
      others: () => { const { there, me } = this.#look(); return there.has(me) ? [...there].filter((key) => key !== me) : []; },
      dial: (keys) => this.#dial(keys),
    });
  }

  /** Whom this device keeps in touch with, those that are in first; read anew. Last those that left by themselves and still have a
   *  line, as far as there is room; after the end whoever still has one. The meeting server cuts the way to everybody else. */
  pins(): Pin[] {
    const standing = [...this.#lines.values()].map(({ pin }) => pin);
    if (this.#stopped) return standing;
    const { pins, left } = this.#look();
    return [...pins, ...standing.filter(({ pub }) => left.has(pub))].slice(0, MOST);
  }

  /** The fingerprints of those it would open a line with, for whoever asks often: up to SEEN_MS old. */
  known(): string[] { return this.#stopped ? [] : this.#whom().pins.map(({ fp }) => fp); }

  /** Only once both sides spoke of their lists on that very line. */
  companyNonce(key: string): string | undefined { return this.#lines.get(key)?.line.companyNonce(); }

  /** A request that may have reached one holder must end on that line before trying another. */
  endAsk(key: string): void {
    const line = this.#lines.get(key)?.line;
    if (line && !line.last) line.close();
  }

  online(key: string): boolean { return this.#lines.has(key); }

  /** To one device, when it is in and has a line: a message, or an ask that waits `ms` for its answer (talk.ts). */
  send(key: string, kind: string, body: unknown): boolean { return this.#talk.send(key, kind, body); }
  ask(key: string, kind: string, body: unknown, ms: number): Promise<Answered> { return this.#talk.ask(key, kind, body, ms); }

  /** Hears from every other device that is in what it knows, and says which ones kept silent for `ms` (talk.ts). */
  refresh(ms: number, but?: string, anew = false): Promise<News> { return this.#talk.refresh(ms, but, anew); }

  /** Opens what is missing and ends what has no reason any more. */
  reach(): void {
    this.#seen = undefined;
    this.#once(OWN, OWN, () => {
      try { this.#reach(); } catch { this.#deps.timers.set(() => this.reach(), FIRST_MS); } // the record cannot be read at the moment
    });
  }

  /** The list is another one now: everybody hears it, and one that is out by it hears that. */
  tell(): void {
    this.#seen = undefined;
    for (const [key, { line }] of this.#lines) this.#tell(key, line);
    this.reach();
  }

  /** Something may have changed on the way to a device: nobody waits out a rest. */
  wake(): void {
    this.#rested();
    this.#waited.clear();
    this.reach();
  }

  /** Every line begins anew, so that both sides say once more what they hold. One that has said its last word goes on to its end. */
  again(): void {
    for (const { line } of [...this.#lines.values()]) if (!line.last) line.close();
    this.wake();
  }

  /** That device is somewhere else on the own network now: for it alone this does what `wake` does for all, whether it has a line
   *  or not. With nothing left in its account every rest stays as it is, and the try at its end finds the new place by itself. */
  found(fp: string): void {
    const pub = this.#stopped ? undefined : this.#whom().pins.find((pin) => pin.fp === fp)?.pub;
    if (!pub) return;
    const places = this.#places.get(pub) ?? new Account(() => this.#deps.clock.now(), PLACES, PLACE_MS);
    this.#places.set(pub, places);
    if (places.left() > 0) {
      if (!this.#lines.has(pub) && !this.#trying.has(pub) && !this.#due.has(OWN)) this.#rest(pub); // after a try without any way none runs
      return;
    }
    places.spend(1);
    const rest = this.#rests.get(pub);
    if (rest) this.#deps.timers.clear(rest.timer);
    this.#rests.delete(pub);
    this.#waited.delete(pub);
    this.reach();
  }

  /** Requests to join here share the account of the other local lines. They do not go through answer. */
  readonly takeAsk = (address: string): boolean => !this.#stopped && this.#knocks.take('near', address);

  /** A device opened a line to this one. True once it has proved a key this one knows. */
  async answer(wire: SocketLike, from: From, address?: string): Promise<boolean> {
    try {
      if (this.#stopped || !this.#knocks.take(from, address)) { wire.close(); return false; }
      this.#setup.add(wire);
      const channel = await acceptSecure(wire, this.#self(), (pub) => {
        if (this.#stopped) return undefined;
        const key = b64url(pub);
        return this.#pin(key) && this.#patience.left(key, this.#out(key)) === 0 ? key : undefined;
      });
      if (this.#stopped) { channel.close(); return false; }
      this.#keep(channel, wire, false);
      return true;
    } catch { try { wire.close(); } catch { /* gone */ } return false; }
    finally { this.#setup.delete(wire); }
  }

  /** A line over what `open` gives, for a way that says itself when it is ready (found-others.ts). It runs beside a try of this
   *  device's own; which of two lines stays is decided as ever. Fails when that device gets none or does not prove its key. */
  async over(key: string, open: () => Promise<PersonWire>): Promise<void> {
    const pin = this.#stopped ? undefined : this.#pin(key);
    if (!pin || this.#patience.left(key, this.#out(key)) > 0) throw new Error('No line with this device now.');
    const wire = await open();
    try {
      if (this.#stopped) throw new Error('The lines ended.');
      this.#setup.add(wire);
      const channel = await connectSecure(wire, this.#self(), pin.fp);
      if (this.#stopped) channel.close(); else this.#keep(channel, wire, true);
    } catch (error) { try { wire.close(); } catch { /* gone */ } throw error; }
    finally { this.#setup.delete(wire); }
  }

  /** Whether that device still answers on its line. One that knows no such question says so, and that is an answer. */
  async answers(key: string, ms: number): Promise<boolean> {
    const { no } = await this.ask(key, 'there', {}, ms);
    return no !== 'silent' && no !== 'away';
  }

  /**
   * This device is out: it tells nothing more, and what it hears counts for nothing. The line on which it has just said its last
   * word is closed by the other side. Every other device that is in has to hear that word too, or it goes on looking for this one:
   * its line stands for its own notice of this removal and nothing else (line.ts, `removed`). All others end now. `done` comes
   * when no line is left, after LAST_MS at the latest.
   */
  end({ is, me, list }: Look, done: () => void): void {
    if (this.#stopped) return;
    this.#silent();
    const removal = is === 'out' && me && list ? noticeFor(list, me)?.removal : undefined;
    const peers = removal && list ? standingOf(list).in : undefined;
    for (const { line } of [...this.#lines.values()]) {
      if (line.last) continue;
      if (removal && peers?.has(line.peer)) line.removed(removal);
      else line.close();
    }
    this.#done = done;
    this.#next = this.#deps.timers.set(() => { for (const { line } of [...this.#lines.values()]) line.close(); }, LAST_MS);
    this.#ended();
  }

  stop(): void {
    this.#silent();
    this.#done = undefined;
    for (const { line } of [...this.#lines.values()]) line.close();
    this.#lines.clear();
  }

  #silent(): void {
    if (!this.#stopped) {
      this.#stopped = true;
      for (const way of this.#deps.ways) try { way.stopOpening?.(); } catch { /* gone */ }
      for (const wire of this.#setup) try { wire.close(); } catch { /* gone */ }
      this.#setup.clear();
    }
    this.#turns.stop();
    this.#talk.stop();
    this.#rested();
    if (this.#next !== undefined) this.#deps.timers.clear(this.#next);
    this.#next = undefined;
  }

  #ended(): void {
    const done = this.#done;
    if (!done || this.#lines.size) return;
    this.#silent();
    this.#done = undefined;
    done();
  }

  #look(): Whom {
    const { store, notes, clock } = this.#deps;
    const at = clock.now();
    const whom = whomOf(store.look(), notes.read(), at);
    this.#seen = { whom, at };
    return whom;
  }

  #whom(): Whom {
    const seen = this.#seen;
    return seen && Math.abs(this.#deps.clock.now() - seen.at) < SEEN_MS ? seen.whom : this.#look();
  }

  #pin(key: string): Pin | undefined { return this.#whom().pins.find(({ pub }) => pub === key); }

  /** Out by this device's list as it is now. */
  #out(key: string): boolean { return !this.#whom().there.has(key); }

  /** Of two lines opened at the same moment the one of the device with the smaller fingerprint stays. */
  #first(fp: string): boolean { return this.#whom().fp < fp; }

  /** When it is that device's turn. What waits already is not added again: it looks at how things are when it comes to it. */
  #once(key: string, what: Line | typeof OWN, work: () => void): void {
    if (this.#stopped || this.#due.has(what)) return;
    this.#due.add(what);
    this.#turns.add(key, () => { this.#due.delete(what); work(); });
  }

  /** A line on which it fails ends, and the next one begins with the whole list; the others hear it all the same. */
  #tell(key: string, line: Line): void {
    this.#once(key, line, () => {
      if (this.#lines.get(key)?.line !== line) return;
      try { line.tell(); } catch { line.close(); }
    });
  }

  #needed(hasPeers: boolean): void {
    for (const way of this.#deps.ways) way.needed?.(hasPeers);
  }

  /** Hearing of a removal changes the pins without changing the list. Leave every other line and its rest as it is. */
  #heard(): void {
    this.#seen = undefined;
    if (this.#stopped) return;
    try { this.#needed(this.#look().pins.length > 0); } catch { /* the next reach reads the record again */ }
  }

  #reach(): void {
    const { pins, left, next } = this.#look();
    const { timers, clock, others } = this.#deps;
    if (this.#next !== undefined) timers.clear(this.#next);
    this.#next = next === undefined ? undefined : timers.set(() => { this.#next = undefined; others(); this.reach(); }, Math.max(FIRST_MS, next - clock.now()));
    const wanted = new Set(pins.map(({ pub }) => pub));
    for (const [key, open] of [...this.#lines]) {
      if (wanted.has(key)) continue;
      if (left.has(key)) open.ends ??= timers.set(() => open.line.close(), LAST_MS); else open.line.close();
    }
    for (const [key, { timer, out }] of this.#rests) {
      if (wanted.has(key) && out === this.#out(key)) continue;
      timers.clear(timer);
      this.#rests.delete(key);
    }
    for (const pin of pins) {
      if (this.#lines.has(pin.pub) || this.#trying.has(pin.pub) || this.#rests.has(pin.pub)) continue;
      const may = this.#patience.left(pin.pub, this.#out(pin.pub)) === 0;
      if (may && (this.#first(pin.fp) || this.#waited.has(pin.pub))) void this.#open(pin); else this.#rest(pin.pub); // the other one opens it, unless it cannot
    }
    this.#needed(pins.length > 0);
  }

  /** For these alone what `wake` does for all: this device opens the line itself, and their rest grows on if that fails. One that
   *  has to wait for its account goes on waiting. */
  #dial(keys: string[]): void {
    for (const key of keys) {
      if (this.#lines.has(key) || this.#trying.has(key) || this.#patience.left(key, this.#out(key)) > 0) continue;
      const rest = this.#rests.get(key);
      if (rest) this.#deps.timers.clear(rest.timer);
      this.#rests.delete(key);
      if (!this.#waited.has(key)) this.#waited.set(key, FIRST_MS / 2);
    }
    this.reach();
  }

  #rested(): void {
    for (const { timer } of this.#rests.values()) this.#deps.timers.clear(timer);
    this.#rests.clear();
  }

  #self() {
    return {
      deviceId: 'my-id', publicKey: fromB64url(this.#whom().me),
      sign: (data: Uint8Array) => {
        if (this.#stopped) throw new Error('The line ended.');
        return this.#deps.sign(data);
      },
    };
  }

  async #open({ fp, pub }: Pin): Promise<void> {
    this.#trying.add(pub);
    let tried = false;
    try {
      for (const way of this.#deps.ways) {
        if (this.#stopped) return;
        let wire: SocketLike | undefined;
        try {
          const opening = way(fp);
          if (!opening) continue;
          tried = true;
          wire = await opening;
          if (this.#stopped) { wire.close(); return; }
          this.#setup.add(wire);
          const channel = await connectSecure(wire, this.#self(), fp);
          if (this.#stopped) { channel.close(); return; }
          this.#keep(channel, wire, true);
          return;
        } catch { try { wire?.close(); } catch { /* gone */ } }
        finally { if (wire) this.#setup.delete(wire); }
      }
    } finally {
      this.#trying.delete(pub);
      if (tried && !this.#lines.has(pub)) this.#rest(pub); // no way at all: the way itself says when there is one
    }
  }

  #rest(pub: string): void {
    if (this.#stopped || this.#rests.has(pub)) return;
    const { there, me } = this.#whom();
    const out = !there.has(pub);
    const ms = Math.min(there.has(me) ? LONGEST_MS : LEFT_MS, (this.#waited.get(pub) ?? FIRST_MS / 2) * 2);
    this.#waited.set(pub, ms);
    const timer = this.#deps.timers.set(() => { this.#rests.delete(pub); this.reach(); }, Math.max(ms, this.#patience.left(pub, out)));
    this.#rests.set(pub, { timer, out });
  }

  #keep(channel: SecureChannel, wire: PersonWire, mine: boolean): void {
    this.#setup.delete(wire);
    wire.proved?.();
    const key = b64url(channel.peerPub);
    const pin = this.#pin(key);
    const purse: Purse = {
      may: () => this.#patience.may(key, this.#out(key)),
      spend: (cost) => this.#patience.spend(key, this.#out(key), cost),
    };
    if (this.#stopped || !pin || !purse.spend({ messages: OPENING })) { channel.close(); return; }
    const now = this.#deps.clock.now();
    const old = this.#lines.get(key);
    if (old && old.mine !== mine && Math.abs(now - old.at) < SAME_MOMENT_MS && old.mine === this.#first(pin.fp)) { channel.close(); return; } // both sides keep the same one of the two
    const line = new Line(channel, { ...this.#deps, heard: () => this.#heard(), further: this.#talk }, purse, (work) => this.#turns.add(key, work));
    wire.onMessage(({ length }) => { if (length >= HEAVY && !purse.spend({ messages: Math.floor(length / HEAVY) })) line.close(); });
    const open: Open = { line, pin, mine, at: now };
    this.#lines.set(key, open);
    this.#waited.delete(key);
    this.#talk.opened(line);
    old?.line.close();
    line.onClose(() => {
      this.#talk.ended(line);
      if (open.ends !== undefined) this.#deps.timers.clear(open.ends);
      if (this.#lines.get(key) !== open) return;
      this.#lines.delete(key);
      this.#rest(key);
      if ((line.last || open.ends !== undefined) && !this.#stopped) this.#deps.others(); // a device that left was a pin until now
      this.#deps.noted();
      this.#ended();
    });
    this.#deps.noted();
    this.#tell(key, line);
  }
}
