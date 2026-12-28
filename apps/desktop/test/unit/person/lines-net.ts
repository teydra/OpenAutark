// Several devices of one person with the lines between them (person/links.ts), on a clock and wires of the test and with real
// encryption. The clock waits until the encryption is done, so no test depends on how fast the machine is.
// Owns: this network, Autark on one PC as far as its lines are concerned, and a device whose key somebody else has.

import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, webcrypto } from 'node:crypto';
import { connectSecure, type SecureChannel, type SocketLike } from '../../../src/runtime/devices/channel.ts';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { Links, type LinksDeps } from '../../../src/runtime/person/links.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import { Kinds } from '../../../src/runtime/person/talk.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { BEGIN, joins, pc, type Pc } from './pcs.ts';
import { fakeTimers, type FakeTimers } from './timers.ts';

export const MINUTE = 60_000;
/** What one list costs at most: shared/person stops at the eleventh wrong signature. */
export const WRONG = 11;
export const fpOf = (key: string): string => fingerprintOf(fromB64url(key));

export interface Site {
  pc: Pc;
  links: Links;
  /** Who deals with messages of further kinds here. */
  kinds: Kinds;
  /** How often the list was read, told, one was to be written down, a connection was signed for, something changed here, the
   *  last line of a removed device was gone, and the meeting server had to hear of other pins. */
  seen: { looks: number; gives: number; takes: number; signs: number; changed: number; ends: number; others: number };
  /** What fails here while it is set. */
  fails: { give?: string; take?: boolean };
  /** What this Autark does when a line opened or ended. */
  on: { noted?: () => void };
  notes: Notes;
}

/** Encryption runs in threads of its own and takes as long as the machine needs. The clock of the test waits for it: without this
 *  count a slow machine lets a handshake run out of its time, or an hour go by before a message is read. */
let underWay = 0;
const encryption = Object.getPrototypeOf(webcrypto.subtle) as Record<string, (...args: unknown[]) => Promise<unknown>>;
for (const name of ['digest', 'importKey', 'exportKey', 'generateKey', 'deriveBits', 'sign', 'verify', 'encrypt', 'decrypt']) {
  const real = encryption[name]!;
  encryption[name] = async function counted(this: unknown, ...args) {
    underWay++;
    try { return await Reflect.apply(real, this, args); } finally { underWay--; }
  };
}

/** The network of a test: who can be dialled, by fingerprint. */
export interface Net { time: FakeTimers; at: Map<string, (wire: SocketLike, from?: 'near' | 'meeting') => void>; pass(ms: number): Promise<void>; settle(): Promise<void> }

export function net(): Net {
  const time = fakeTimers(BEGIN);
  const settle = async () => { for (let still = 0; still < 12; still = underWay ? 0 : still + 1) await new Promise((resolve) => { setImmediate(resolve); }); };
  const pass = async (ms: number) => {
    const end = time.at + ms;
    for (await settle(); time.step(end);) await settle();
    time.at = end;
  };
  return { time, at: new Map(), pass, settle };
}

/** Autark on that PC, as far as the lines are concerned. */
export function site(t: TestContext, { time, at }: Net, one: Pc, kinds = new Kinds()): Site {
  one.now = time.now;
  const { store, speaker } = one;
  const seen = { looks: 0, gives: 0, takes: 0, signs: 0, changed: 0, ends: 0, others: 0 };
  const fails: Site['fails'] = {};
  const on: Site['on'] = {};
  const notes = new Notes(store.notes);
  const links: Links = new Links({
    store: { look: () => { seen.looks++; return store.look(); } },
    speaker: {
      give: (to) => { seen.gives++; if (fails.give === to) throw new Error('cannot be read'); return speaker.give(to); },
      take: (from, given) => { seen.takes++; if (fails.take) throw new Error('the disk is full'); return speaker.take(from, given); },
      hear: (from, notice) => speaker.hear(from, notice),
      trusts: (key) => speaker.trusts(key),
    },
    notes, clock: { now: time.now } as LinksDeps['clock'], timers: time.timers, card: () => ({ name: one.mark ?? 'PC', kind: 'pc' }),
    ways: [(fp) => { const there = at.get(fp); if (!there) return undefined; const [mine, other] = socketPair(); there(other); return Promise.resolve(mine); }],
    sign: (data) => { seen.signs++; return fromB64url(speaker.sign(data)); },
    changed: () => { seen.changed++; if (one.is === 'out') links.end(store.look(), () => { seen.ends++; }); else links.tell(); }, // as the service does it
    noted: () => on.noted?.(), others: () => { seen.others++; }, kinds,
  });
  at.set(fpOf(one.me), (wire, from = 'meeting') => void links.answer(wire, from));
  t.after(() => links.stop());
  return { pc: one, links, kinds, seen, fails, on, notes };
}

/** Devices of one person in a row: the first began, each one let in the next one it is named for. */
export async function people(t: TestContext, ...how: [name: string, by?: string][]): Promise<Record<string, Pc>> {
  const all: Record<string, Pc> = {};
  for (const [name, by] of how) {
    const one = all[name] = await pc(t, name);
    if (by) assert.equal(await joins(one, all[by]!), 'in'); else await one.speaker.begin();
  }
  return all;
}

export const list = (one: Pc) => one.store.look().list!;
export const has = (one: Pc, other: Pc): boolean => one.speaker.trusts(other.me);

/** The far end of a dial that comes to nothing: it counts, and hangs up at the first word, because before that nobody listens for its end. */
export const hangsUp = (count: () => void) => (wire: SocketLike): void => { count(); wire.onMessage(() => wire.close()); };

/** A device whose key somebody else has: what it says is the test's. */
export class Stolen {
  readonly pc: Pc;
  readonly #net: Net;
  /** Handshakes that came through. */
  lines = 0;
  constructor(at: Net, one: Pc) { this.#net = at; this.pc = one; }

  /** Opens a line to `to` now; undefined: it was refused. */
  async open(to: Pc): Promise<{ channel: SecureChannel; heard: { t: string; left?: boolean }[]; closed(): boolean } | undefined> {
    const [mine, other] = socketPair();
    this.#net.at.get(fpOf(to.me))!(other);
    const self = { deviceId: 'my-id', publicKey: fromB64url(this.pc.me), sign: (data: Uint8Array) => fromB64url(this.pc.speaker.sign(data)) };
    let channel: SecureChannel;
    try { channel = await connectSecure(mine, self, fpOf(to.me)); } catch { return undefined; }
    const heard: { t: string; left?: boolean }[] = [];
    let closed = false;
    channel.onMessage((message) => { heard.push(message as { t: string; left?: boolean }); });
    channel.onClose(() => { closed = true; });
    await this.#net.settle();
    if (closed) return undefined;
    this.lines++;
    return { channel, heard, closed: () => closed };
  }

  /** So many entries that look right and whose signatures do not hold. */
  wrong(many = 40): object[] {
    const any = (bytes: number) => randomBytes(bytes).toString('base64url');
    const { root } = this.pc.store.look();
    return Array.from({ length: many }, () => ({ t: 'add', root, by: this.pc.me, key: any(32), join: any(16), yes: any(64), sig: any(64) }));
  }
  says(entries: readonly unknown[]): object { return { t: 'list', v: 1, list: entries, card: { name: 'Mine', kind: 'phone' }, cards: {}, agents: {} }; }
}
