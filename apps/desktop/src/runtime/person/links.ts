// The lines from this device to the person's other ones (My ID, 23.12.2026): whom it keeps in touch with, one line for each,
// opened over whatever way there is (`Way`: the own network, the meeting server) and opened again when it broke.
// In touch are the devices that are in; those that are out and have not heard it; and, for a device that left by itself, the
// ones that do not know yet. A key that is none of these gets no line, whatever it says: it is refused in the handshake,
// before a single message, and so is a device this one has not heard of yet. That one is heard of from the device that let it in.
// One that makes too much work gets no line for a while, whoever would open it (patience.ts).
// Owns: these lines, and when to try again. Never: what is said on them (line.ts), how a way finds the other device.

import { standingOf } from '../../shared/person/index.ts';
import type { Timers } from '../devices/mesh.ts';
import { acceptSecure, connectSecure, type SecureChannel, type SocketLike } from '../devices/channel.ts';
import { b64url, fingerprintOf, fromB64url } from '../devices/keys.ts';
import { entryId, Line, type LineDeps } from './line.ts';
import { OPENING, Patience, type Purse } from './patience.ts';

export interface Pin { fp: string; pub: string }
/** Undefined: the device cannot be reached this way now. */
export type Way = (fp: string) => Promise<SocketLike> | undefined;

/** What the meeting server takes as one device's peers. */
const MAX_PINS = 64;
const FIRST_MS = 2_000;
const LONGEST_MS = 60_000;
/** Two lines opened at each other at the same moment. */
const SAME_MOMENT_MS = 10_000;

export interface LinksDeps extends LineDeps {
  ways: Way[];
  timers: Timers;
  sign(data: Uint8Array): Uint8Array;
}

interface Open { line: Line; mine: boolean; at: number }

export class Links {
  readonly #deps: LinksDeps;
  readonly #lines = new Map<string, Open>();
  readonly #trying = new Set<string>();
  /** `out`: whether the device was out when the rest began. A removal ends the rest, because the device has to hear it. */
  readonly #rests = new Map<string, { timer: ReturnType<Timers['set']>; out: boolean }>();
  /** How long the last rest before a try was; a line that stands ends the count. */
  readonly #waited = new Map<string, number>();
  readonly #patience: Patience;
  #stopped = false;

  constructor(deps: LinksDeps) {
    this.#deps = deps;
    this.#patience = new Patience(() => deps.clock.now());
  }

  /** Whom this device keeps in touch with, those that are in first. */
  pins(): Pin[] {
    const { list, me } = this.#deps.store.look();
    if (!list || !me) return [];
    const { in: there, ever, finished } = standingOf(list);
    if (finished) return [];
    const { knows, told } = this.#deps.notes.read();
    const others = [...there].filter((key) => key !== me);
    const leaving = list.find((entry) => entry.t === 'leave' && entry.by === me);
    const keys = there.has(me) ? [...others, ...[...ever].filter((key) => key !== me && !there.has(key) && told[key] === undefined && removed(list, key))]
      : leaving ? others.filter((key) => !knows[entryId(leaving)]?.includes(key)) : [];
    return keys.slice(0, MAX_PINS).map((pub) => ({ pub, fp: fingerprintOf(fromB64url(pub)) }));
  }

  online(key: string): boolean { return this.#lines.has(key); }

  /** Opens what is missing and ends what has no reason any more. */
  reach(): void {
    if (this.#stopped) return;
    const pins = this.pins();
    for (const [key, { line }] of this.#lines) if (!pins.some(({ pub }) => pub === key)) line.close();
    const outside = this.#outside();
    for (const [key, { timer, out }] of this.#rests) {
      if (pins.some(({ pub }) => pub === key) && out === outside(key)) continue;
      this.#deps.timers.clear(timer);
      this.#rests.delete(key);
    }
    for (const pin of pins) {
      if (this.#lines.has(pin.pub) || this.#trying.has(pin.pub) || this.#rests.has(pin.pub)) continue;
      const out = outside(pin.pub);
      const may = this.#patience.left(pin.pub, out) === 0;
      if (may && (this.#first(pin.fp) || this.#waited.has(pin.pub))) void this.#open(pin); else this.#rest(pin.pub, out); // the other one opens it, unless it cannot
    }
  }

  /** The list is another one now: everybody hears it, and one that is out by it hears that. */
  tell(): void {
    for (const { line } of [...this.#lines.values()]) line.tell();
    this.reach();
  }

  /** Something may have changed on the way to a device: nobody waits out a rest. */
  wake(): void {
    this.#rested();
    this.#waited.clear();
    this.reach();
  }

  /** A device opened a line to this one. */
  async answer(wire: SocketLike): Promise<void> {
    try {
      const channel = await acceptSecure(wire, this.#self(), (pub) => {
        const key = b64url(pub);
        return this.pins().some((pin) => pin.pub === key) && this.#patience.left(key, this.#outside()(key)) === 0 ? key : undefined;
      });
      this.#keep(channel, false);
    } catch { try { wire.close(); } catch { /* gone */ } }
  }

  stop(): void {
    this.#stopped = true;
    this.#rested();
    for (const { line } of [...this.#lines.values()]) line.close();
    this.#lines.clear();
  }

  #rested(): void {
    for (const { timer } of this.#rests.values()) this.#deps.timers.clear(timer);
    this.#rests.clear();
  }

  #self() {
    return { deviceId: 'my-id', publicKey: fromB64url(this.#deps.store.look().me ?? ''), sign: (data: Uint8Array) => this.#deps.sign(data) };
  }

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
          this.#keep(await connectSecure(wire, this.#self(), fp), true);
          return;
        } catch { try { wire?.close(); } catch { /* gone */ } }
      }
    } finally {
      this.#trying.delete(pub);
      if (tried && !this.#lines.has(pub)) this.#rest(pub); // no way at all: the way itself says when there is one
    }
  }

  #rest(pub: string, out = this.#outside()(pub)): void {
    if (this.#stopped || this.#rests.has(pub)) return;
    const ms = Math.min(LONGEST_MS, (this.#waited.get(pub) ?? FIRST_MS / 2) * 2);
    this.#waited.set(pub, ms);
    const timer = this.#deps.timers.set(() => { this.#rests.delete(pub); this.reach(); }, Math.max(ms, this.#patience.left(pub, out)));
    this.#rests.set(pub, { timer, out });
  }

  #keep(channel: SecureChannel, mine: boolean): void {
    const key = b64url(channel.peerPub);
    const pin = this.pins().find(({ pub }) => pub === key);
    const purse: Purse = {
      may: () => this.#patience.may(key, this.#outside()(key)),
      spend: (cost) => this.#patience.spend(key, this.#outside()(key), cost),
    };
    if (this.#stopped || !pin || !purse.spend({ messages: OPENING })) { channel.close(); return; }
    const now = this.#deps.clock.now();
    const old = this.#lines.get(key);
    if (old && old.mine !== mine && now - old.at < SAME_MOMENT_MS && old.mine === this.#first(pin.fp)) { channel.close(); return; } // both sides keep the same one of the two
    const line = new Line(channel, this.#deps, purse);
    const open: Open = { line, mine, at: now };
    this.#lines.set(key, open);
    this.#waited.delete(key);
    old?.line.close();
    line.onClose(() => {
      if (this.#lines.get(key) !== open) return;
      this.#lines.delete(key);
      this.#rest(key);
      this.#deps.noted();
    });
    this.#deps.noted();
    line.tell();
  }

  /** Who is out by this device's list as it is now. */
  #outside(): (key: string) => boolean {
    const { list } = this.#deps.store.look();
    const there = list && standingOf(list).in;
    return (key) => !there?.has(key);
  }

  /** Of two lines opened at the same moment the one of the device with the smaller fingerprint stays. */
  #first(fp: string): boolean { return fingerprintOf(fromB64url(this.#deps.store.look().me ?? '')) < fp; }
}

const removed = (list: Parameters<typeof standingOf>[0], key: string): boolean => {
  const lone = list.some((entry) => entry.t === 'leave' && entry.by === key);
  return !lone || list.some((entry) => entry.t === 'remove' && entry.out.includes(key));
};
