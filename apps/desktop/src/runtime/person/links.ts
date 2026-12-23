// The lines from this device to the person's other ones (My ID, 23.12.2026): whom it keeps in touch with, one line for each,
// opened over whatever way there is (`Way`: the own network, the meeting server) and opened again when it broke.
// In touch are the devices that are in; those that are out and have not heard it; and, for a device that left by itself, the
// ones that do not know yet. A key that is none of these gets no line, whatever it says: it is refused in the handshake,
// before a single message, and so is a device this one has not heard of yet. That one is heard of from the device that let it in.
// Owns: these lines, and when to try again. Never: what is said on them (line.ts), how a way finds the other device.

import { standingOf } from '../../shared/person/index.ts';
import type { Timers } from '../devices/mesh.ts';
import { acceptSecure, connectSecure, type SecureChannel, type SocketLike } from '../devices/channel.ts';
import { b64url, fingerprintOf, fromB64url } from '../devices/keys.ts';
import { entryId, Line, type LineDeps } from './line.ts';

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
  readonly #rests = new Map<string, ReturnType<Timers['set']>>();
  /** How long the last rest before a try was; a line that stands ends the count. */
  readonly #waited = new Map<string, number>();
  #stopped = false;

  constructor(deps: LinksDeps) { this.#deps = deps; }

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
    for (const [key, timer] of this.#rests) if (!pins.some(({ pub }) => pub === key)) { this.#deps.timers.clear(timer); this.#rests.delete(key); }
    for (const pin of pins) {
      if (this.#lines.has(pin.pub) || this.#trying.has(pin.pub) || this.#rests.has(pin.pub)) continue;
      if (this.#first(pin.fp) || this.#waited.has(pin.pub)) void this.#open(pin); else this.#rest(pin.pub); // the other one opens it, unless it cannot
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
      const channel = await acceptSecure(wire, this.#self(), (pub) => { const key = b64url(pub); return this.pins().some((pin) => pin.pub === key) ? key : undefined; });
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
    for (const timer of this.#rests.values()) this.#deps.timers.clear(timer);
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

  #rest(pub: string): void {
    if (this.#stopped || this.#rests.has(pub)) return;
    const ms = Math.min(LONGEST_MS, (this.#waited.get(pub) ?? FIRST_MS / 2) * 2);
    this.#waited.set(pub, ms);
    this.#rests.set(pub, this.#deps.timers.set(() => { this.#rests.delete(pub); this.reach(); }, ms));
  }

  #keep(channel: SecureChannel, mine: boolean): void {
    const key = b64url(channel.peerPub);
    const pin = this.pins().find(({ pub }) => pub === key);
    if (this.#stopped || !pin) { channel.close(); return; }
    const now = this.#deps.clock.now();
    const old = this.#lines.get(key);
    if (old && old.mine !== mine && now - old.at < SAME_MOMENT_MS && old.mine === this.#first(pin.fp)) { channel.close(); return; } // both sides keep the same one of the two
    const line = new Line(channel, this.#deps);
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

  /** Of two lines opened at the same moment the one of the device with the smaller fingerprint stays. */
  #first(fp: string): boolean { return fingerprintOf(fromB64url(this.#deps.store.look().me ?? '')) < fp; }
}

const removed = (list: Parameters<typeof standingOf>[0], key: string): boolean => {
  const lone = list.some((entry) => entry.t === 'leave' && entry.by === key);
  return !lone || list.some((entry) => entry.t === 'remove' && entry.out.includes(key));
};
