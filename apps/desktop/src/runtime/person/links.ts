// The lines from this device to the person's other ones (My ID, 23.12.2026): one for each it keeps in touch with (whom.ts),
// opened over whatever way there is (`Way`: the own network, the meeting server) and opened again when it broke.
// A key that is none of these gets no line, whatever it says: it is refused in the handshake, before a single message, and so is
// a device this one has not heard of yet. That one is heard of from the device that let it in.
// One that makes too much work gets no line for a while, whoever would open it (patience.ts). What is said on the lines, and what
// is told on them, goes one thing after the other (turns.ts). Refusing somebody reads nothing from the disk: whom this device
// knows is kept for SEEN_MS, and read anew at each change.
// A device that is out ends all of them, the one with its last word only when the other side has it (`end`).
// Owns: these lines, and when to try again. Never: what is said on them (line.ts), how a way finds the other device.

import type { Timers } from '../devices/mesh.ts';
import { acceptSecure, connectSecure, type SecureChannel, type SocketLike } from '../devices/channel.ts';
import { b64url, fromB64url } from '../devices/keys.ts';
import { Line, type LineDeps } from './line.ts';
import { Account, OPENING, Patience, type Purse } from './patience.ts';
import { Turns } from './turns.ts';
import { whomOf, type Pin, type Whom } from './whom.ts';

/** Undefined: the device cannot be reached this way now. */
export type Way = (fp: string) => Promise<SocketLike> | undefined;

const FIRST_MS = 2_000;
const LONGEST_MS = 60_000;
/** Two lines opened at each other at the same moment. */
const SAME_MOMENT_MS = 10_000;
const SEEN_MS = 1_000;
/** So long the line with a removed device's last word waits for the other side to close it. */
export const LAST_MS = 10_000;
/** How a line came here: over the own network, or over the meeting server. */
export type From = 'near' | 'meeting';
/** Lines others may open here on each way, whoever they are: this many at once, then one each KNOCK_MS. The own ones do not count.
 *  Each way has its own account, so whoever fills one of them does not close the other. */
export const KNOCKS = 20;
const KNOCK_MS = 50;
/** A message costs one more for each of these. The longest list there can be still fits into what a device has at once. */
export const HEAVY = 512 * 1024;
/** The turn of this device itself, beside those of the others. */
const OWN = '';

export interface LinksDeps extends LineDeps {
  ways: Way[];
  timers: Timers;
  sign(data: Uint8Array): Uint8Array;
  /** Others are its pins now though the list is the same (whom.ts): the meeting server has to hear it. */
  others(): void;
}

interface Open { line: Line; pin: Pin; mine: boolean; at: number }

export class Links {
  readonly #deps: LinksDeps;
  readonly #lines = new Map<string, Open>();
  readonly #trying = new Set<string>();
  /** `out`: whether the device was out when the rest began. A removal ends the rest, because the device has to hear it. */
  readonly #rests = new Map<string, { timer: ReturnType<Timers['set']>; out: boolean }>();
  /** How long the last rest before a try was; a line that stands ends the count. */
  readonly #waited = new Map<string, number>();
  readonly #patience: Patience;
  readonly #knocks: Record<From, Account>;
  readonly #turns: Turns;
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
    this.#knocks = { near: new Account(now, KNOCKS, KNOCK_MS), meeting: new Account(now, KNOCKS, KNOCK_MS) };
    this.#turns = new Turns(deps.timers, now);
  }

  /** Whom this device keeps in touch with, those that are in first; read anew. After the end whoever still has a line: the meeting
   *  server cuts the way to everybody else. */
  pins(): Pin[] { return this.#stopped ? [...this.#lines.values()].map(({ pin }) => pin) : this.#look().pins; }

  /** The fingerprints of those it would open a line with, for whoever asks often: up to SEEN_MS old. */
  known(): string[] { return this.#stopped ? [] : this.#whom().pins.map(({ fp }) => fp); }

  online(key: string): boolean { return this.#lines.has(key); }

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

  /** A device opened a line to this one. True once it has proved a key this one knows. */
  async answer(wire: SocketLike, from: From): Promise<boolean> {
    const knocks = this.#knocks[from];
    try {
      if (this.#stopped || knocks.left() > 0) { wire.close(); return false; }
      knocks.spend(1);
      const channel = await acceptSecure(wire, this.#self(), (pub) => {
        const key = b64url(pub);
        return this.#pin(key) && this.#patience.left(key, this.#out(key)) === 0 ? key : undefined;
      });
      this.#keep(channel, wire, false);
      return true;
    } catch { try { wire.close(); } catch { /* gone */ } return false; }
  }

  /**
   * This device is out: it tells nothing more, and what it hears counts for nothing. Every line ends but one on which it has just
   * said its last word; that one the other side closes. `done` comes when no line is left, after LAST_MS at the latest.
   */
  end(done: () => void): void {
    if (this.#stopped) return;
    this.#silent();
    for (const { line } of [...this.#lines.values()]) if (!line.last) line.close();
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
    this.#stopped = true;
    this.#turns.stop();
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

  #reach(): void {
    const { pins, next } = this.#look();
    const { timers, clock, others } = this.#deps;
    if (this.#next !== undefined) timers.clear(this.#next);
    this.#next = next === undefined ? undefined : timers.set(() => { this.#next = undefined; others(); this.reach(); }, Math.max(FIRST_MS, next - clock.now()));
    const wanted = new Set(pins.map(({ pub }) => pub));
    for (const [key, { line }] of [...this.#lines]) if (!wanted.has(key)) line.close();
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
  }

  #rested(): void {
    for (const { timer } of this.#rests.values()) this.#deps.timers.clear(timer);
    this.#rests.clear();
  }

  #self() { return { deviceId: 'my-id', publicKey: fromB64url(this.#whom().me), sign: (data: Uint8Array) => this.#deps.sign(data) }; }

  async #open({ fp, pub }: Pin): Promise<void> {
    this.#trying.add(pub);
    let tried = false;
    try {
      for (const way of this.#deps.ways) {
        const opening = way(fp);
        if (!opening) continue;
        tried = true;
        let wire: SocketLike | undefined;
        try {
          wire = await opening;
          this.#keep(await connectSecure(wire, this.#self(), fp), wire, true);
          return;
        } catch { try { wire?.close(); } catch { /* gone */ } }
      }
    } finally {
      this.#trying.delete(pub);
      if (tried && !this.#lines.has(pub)) this.#rest(pub); // no way at all: the way itself says when there is one
    }
  }

  #rest(pub: string): void {
    if (this.#stopped || this.#rests.has(pub)) return;
    const out = this.#out(pub);
    const ms = Math.min(LONGEST_MS, (this.#waited.get(pub) ?? FIRST_MS / 2) * 2);
    this.#waited.set(pub, ms);
    const timer = this.#deps.timers.set(() => { this.#rests.delete(pub); this.reach(); }, Math.max(ms, this.#patience.left(pub, out)));
    this.#rests.set(pub, { timer, out });
  }

  #keep(channel: SecureChannel, wire: SocketLike, mine: boolean): void {
    const key = b64url(channel.peerPub);
    const pin = this.#pin(key);
    const purse: Purse = {
      may: () => this.#patience.may(key, this.#out(key)),
      spend: (cost) => this.#patience.spend(key, this.#out(key), cost),
    };
    if (this.#stopped || !pin || !purse.spend({ messages: OPENING })) { channel.close(); return; }
    const now = this.#deps.clock.now();
    const old = this.#lines.get(key);
    if (old && old.mine !== mine && now - old.at < SAME_MOMENT_MS && old.mine === this.#first(pin.fp)) { channel.close(); return; } // both sides keep the same one of the two
    const line = new Line(channel, this.#deps, purse, (work) => this.#turns.add(key, work));
    wire.onMessage(({ length }) => { if (length >= HEAVY && !purse.spend({ messages: Math.floor(length / HEAVY) })) line.close(); });
    const open: Open = { line, pin, mine, at: now };
    this.#lines.set(key, open);
    this.#waited.delete(key);
    old?.line.close();
    line.onClose(() => {
      if (this.#lines.get(key) !== open) return;
      this.#lines.delete(key);
      this.#rest(key);
      this.#deps.noted();
      this.#ended();
    });
    this.#deps.noted();
    this.#tell(key, line);
  }
}
