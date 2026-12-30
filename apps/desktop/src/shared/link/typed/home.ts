// Pairing in the home network (29.12.2026), also without internet: every open socket between two devices here (ws://<ip>:<port>/pair)
// stands beside the relays as one more of them. One text frame is the sealed content of one event, with the same roots, messages and
// words; there is no topic and no signature, and the clocks of the two are not compared.
//   const home = new Home(timers, now);  home.join(wire);        // a socket that was dialed or came in
//   const path = home.path({ meeting, takes, read });            // stands also before a socket does
// What is sent goes to the sockets this root was heard from; until then to all of them, as a relay would pass it on.
// Owns: these frames, which root they belong to, a limit for each socket. Never: finding or dialing a device, how many sockets there are.

import { fromUtf8, hex, random } from '../../bytes.ts';
import type { Timers } from '../../flow/timers.ts';
import type { Wire } from '../channel.ts';
import type { Key } from '../crypto.ts';
import { readMessage, VERSION, writeMessage, type Ask, type Body, type Message } from '../find/messages.ts';
import type { Path } from '../find/pieces.ts';
import { CHARS, openMessage, sealKey, sealMessage, type Meeting } from '../find/roots.ts';
import { ASK_EVERY } from './rules.ts';

const MINUTE = 60_000;
/** Frames a socket may send in a minute; a long word is 20. */
const PER_MINUTE = 300;
const REMEMBERED = 10 * MINUTE;
/** The longest frame; the listener of the socket takes no longer one either. */
export const MAX_FRAME = CHARS[CHARS.length - 1]!;

export interface PathSpec { meeting: Meeting; takes: readonly Body['t'][]; read(message: Message): void }
/** Where a pairing can run. `path`: undefined while it is off. */
export interface Ground { path(spec: PathSpec): Path | undefined }

interface Stand { spec: PathSpec; key: Promise<Key>; heard: Set<Wire>; seen: Map<string, number>; asked?: { ask: Ask; at: number } }

export class Home implements Ground {
  private readonly timers: Timers;
  private readonly now: () => number;
  private readonly f = hex(random(8));
  private readonly wires = new Set<Wire>();
  private readonly stands = new Set<Stand>();

  constructor(timers: Timers, now: () => number) { this.timers = timers; this.now = now; }

  join(wire: Wire): void {
    this.wires.add(wire);
    let count = 0;
    let since = this.now();
    // One after the other: a socket keeps one job busy at most.
    let before: Promise<void> = Promise.resolve();
    wire.onClose(() => this.leave(wire));
    wire.onMessage((data, isText) => {
      const now = this.now();
      if (Math.abs(now - since) >= MINUTE) { since = now; count = 0; }
      if (!isText || data.length > MAX_FRAME || ++count > PER_MINUTE) { this.leave(wire); wire.close(1008); return; }
      const content = fromUtf8(data);
      before = before.then(() => (this.wires.has(wire) ? this.open(wire, content) : undefined)).catch(() => undefined);
    });
    // Whoever asks need not wait for the next time: the socket may stand seconds after the first `ask`.
    for (const { asked, key } of this.stands) if (asked && this.now() - asked.at < ASK_EVERY) void this.sealed(key, asked.ask).then((frame) => give(wire, frame));
  }

  path(spec: PathSpec): Path {
    const stand: Stand = { spec, key: sealKey(spec.meeting.root), heard: new Set(), seen: new Map() };
    const ends = new Set<() => void>();
    const waiting = new Set<ReturnType<Timers['set']>>();
    this.stands.add(stand);
    return {
      sends: true,
      now: this.now,
      send: async (body) => {
        if (body.t === 'ask') stand.asked = { ask: body, at: this.now() };
        const frame = await this.sealed(stand.key, body);
        if (!this.stands.has(stand)) return false;
        return [...(stand.heard.size ? stand.heard : this.wires)].map((wire) => give(wire, frame)).includes(true);
      },
      later: (run, ms) => {
        if (!this.stands.has(stand)) return () => {};
        const timer = this.timers.set(() => { waiting.delete(timer); run(); }, ms);
        waiting.add(timer);
        return () => { waiting.delete(timer); this.timers.clear(timer); };
      },
      onEnd: (run) => { ends.add(run); },
      close: () => {
        if (!this.stands.delete(stand)) return;
        for (const timer of waiting) this.timers.clear(timer);
        waiting.clear();
        for (const run of ends) run();
      },
    };
  }

  private leave(wire: Wire): void {
    this.wires.delete(wire);
    for (const one of this.stands) one.heard.delete(wire);
  }
  private async sealed(key: Promise<Key>, body: Body): Promise<string> {
    const message = { v: VERSION, m: hex(random(8)), f: this.f, ts: Math.floor(this.now() / 1000), ...body } as Message;
    return sealMessage(await key, writeMessage(message), random(12));
  }

  private async open(wire: Wire, content: string): Promise<void> {
    for (const one of [...this.stands]) {
      const json = await openMessage(await one.key, content);
      if (!json) continue;
      const read = readMessage(json);
      if (!('message' in read) || !this.stands.has(one)) return;
      const { message } = read;
      if (!one.spec.takes.includes(message.t) || message.f === this.f || !this.isNew(one, message.m)) return;
      if (this.wires.has(wire)) one.heard.add(wire);
      one.spec.read(message);
      return;
    }
  }
  private isNew({ seen }: Stand, m: string): boolean {
    const now = this.now();
    for (const [one, until] of seen) { if (until > now) break; seen.delete(one); }
    if (seen.has(m)) return false;
    seen.set(m, now + REMEMBERED);
    return true;
  }
}

/** A socket that broke says so by itself. */
const give = (wire: Wire, frame: string): boolean => { try { wire.send(frame); return true; } catch { return false; } };
