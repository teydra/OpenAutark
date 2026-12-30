// One way to another device (29.12.2026): a root both know, the place this side listens at and the place it sends to. A pair has
// one place each; a number, a QR, a code and a link have one for both; a door is only listened at, and who knocks there only sends.
// A message that comes in passes, in this order: the seal, its form and time, our own echo, one seen before, the count a minute.
// Owns: sealing and opening, the numbers every message carries, what is dropped. Never: which relays, what a message means.

import { hex, random, type Bytes } from '../../bytes.ts';
import type { Key } from '../crypto.ts';
import { isOwn, ownNumber, writeEvent, type Event } from './event.ts';
import type { Line } from './line.ts';
import { readMessage, VERSION, writeMessage, type Body, type Message } from './messages.ts';
import { hourOf, openMessage, sealKey, sealMessage, topic } from './roots.ts';
import type { Hub, Inbox, Listener, Outgoing, Sender } from './walk.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** A word may wait behind others, an introduction is worth nothing later. */
const WORD_FOR = 60 * SECOND;
const SENT_FOR = 10 * SECOND;
/** The same sealed event for all relays, unless they take it too far apart. */
const SAME_FOR = 10 * SECOND;
const REMEMBERED = 10 * MINUTE;
/** Different messages read a minute under one root, and from one number: one sender can send 60. */
const PER_MINUTE = 600;
const PER_SENDER = 120;

export interface WaySpec {
  root: Bytes;
  /** The place this side listens at (roots.ts). Left out, it only sends. */
  mine?: Bytes;
  /** The place the other side listens at. Left out, this side only listens. */
  theirs?: Bytes;
  /** The kinds this way is for; every other one is dropped, whoever holds the root. */
  takes: readonly Body['t'][];
  /** Tells a device of another version so. Only under the root of a pair or a talk, where a stranger cannot ask. */
  answersOld?: boolean;
  /** Every message once, checked for its form and its time. What it means and whether it was awaited is the reader's to judge. */
  read(message: Message): void;
}

const RANK: Readonly<Record<Body['t'], number>> = { offer: 0, answer: 0, hello: 1, ask: 1, take: 1, meet: 1, got: 1, old: 1, say: 2 };

export class Way implements Listener {
  readonly root: Bytes;
  /** This side's own number in every message, new per way. */
  readonly f: string;
  /** False: it only listens. */
  readonly sends: boolean;
  private readonly own: Bytes;
  private readonly spec: WaySpec;
  private readonly hub: Hub;
  private readonly inbox: Inbox | undefined;
  private readonly sender: (() => Sender) | undefined;
  private readonly ended: () => void;
  private readonly key: Promise<Key>;
  private readonly seen = new Map<string, number>();
  private readonly underWay = new Set<() => void>();
  private readonly ups = new Set<() => void>();
  private readonly ends = new Set<() => void>();
  private readonly timers = new Set<() => void>();
  private waitingHello: { body: string; item: Outgoing; sent: Promise<boolean> } | undefined;
  private count = 0;
  private readonly from = new Map<string, number>();
  private countedFrom = 0;
  private toldOld = -Infinity;
  private closed = false;

  /** Made by Finder.way. */
  constructor(spec: WaySpec, own: Bytes, hub: Hub, inbox: Inbox | undefined, sender: (() => Sender) | undefined, ended: () => void) {
    this.spec = spec;
    this.root = spec.root;
    this.f = ownNumber(own);
    this.own = own;
    this.sends = !!sender;
    this.hub = hub;
    this.inbox = inbox;
    this.sender = sender;
    this.ended = ended;
    this.key = sealKey(spec.root);
    inbox?.add(this);
  }

  /** An answer would arrive now: one of the own relays stands. A way that only sends has none to wait for. */
  stands(): boolean { return !this.closed && (!this.inbox || this.inbox.hears(this)); }
  /** Runs each time the own relays stand again after none did. */
  onUp(run: () => void): void { this.ups.add(run); }
  stood(): void { for (const run of this.ups) run(); }
  /** Runs when the way is closed. */
  onEnd(run: () => void): void { this.ends.add(run); }
  now(): number { return this.hub.now(); }
  /** A timer that ends with the way; what it returns calls it off. */
  later(run: () => void, ms: number): () => void {
    if (this.closed) return () => {};
    const cancel = this.hub.later(() => { this.timers.delete(stop); run(); }, ms);
    const stop = (): void => { this.timers.delete(stop); cancel(); };
    this.timers.add(stop);
    return stop;
  }

  /**
   * Sends to the relays of the other side, as soon as an answer could arrive here. True: it went out to at least one relay;
   * whether anybody read it only the other side's answer says. False: none took it in time. Throws when `body` has a wrong form.
   */
  send(body: Body): Promise<boolean> {
    const { sender } = this;
    if (!sender) throw new Error('this way only listens');
    if (this.closed) return Promise.resolve(false);
    const m = hex(random(8));
    const json = (ts: number): Bytes => writeMessage({ v: VERSION, m, f: this.f, ts, ...body } as Message);
    json(this.hub.clock.seconds());
    const lasts = body.t === 'say' ? WORD_FOR : SENT_FOR;
    const until = this.hub.now() + lasts;
    const text = body.t === 'hello' ? JSON.stringify(body) : '';
    if (text && this.waitingHello?.body === text) {
      // The same hello still waits in its queues: it keeps its place there and only waits longer.
      this.waitingHello.item.until = until;
      return this.waitingHello.sent;
    }
    let item!: Outgoing;
    const sent = new Promise<boolean>((resolve) => {
      let made: Promise<Event> | undefined;
      let madeAt = 0;
      item = {
        rank: RANK[body.t],
        until,
        gone: new Set(),
        mayGo: () => this.stands(),
        make: (again) => {
          const now = this.hub.now();
          if (!made || again || now - madeAt > SAME_FOR) { made = this.sealed(json); madeAt = now; }
          return made;
        },
        left: () => { free(); resolve(true); },
        back: (line: Line) => { item.gone.delete(line.host); this.hub.changed(); },
      };
      const free = (): void => { if (this.waitingHello?.item === item) this.waitingHello = undefined; };
      // Copies for other relays may still wait after the first one left: `close` ends those too.
      const stop = (): void => { item.until = 0; this.underWay.delete(stop); free(); resolve(false); };
      const late = (): void => { const more = item.until - this.hub.now(); if (more > 0) this.later(late, Math.min(more, lasts)); else stop(); };
      this.underWay.add(stop);
      sender().add(item);
      this.later(late, lasts);
    });
    if (text) this.waitingHello = { body: text, item, sent };
    return sent;
  }
  private async sealed(json: (ts: number) => Bytes): Promise<Event> {
    const seconds = this.hub.clock.seconds();
    const [name, content] = await Promise.all([topic(this.root, hourOf(seconds)), this.key.then((key) => sealMessage(key, json(seconds), random(12)))]);
    return writeEvent(name, content, this.hub.clock.date());
  }

  /** From the inbox: something on one of this way's topics. */
  heard(content: string): void { void this.open(content); }
  private async open(content: string): Promise<void> {
    const json = await openMessage(await this.key, content);
    if (!json || this.closed) return;
    const read = readMessage(json, this.hub.clock.seconds());
    if ('refused' in read) {
      // The seal is right, so it is one of ours: perhaps it is this clock that is wrong.
      if (read.refused === 'time') void this.hub.clock.check();
      if (read.refused === 'version') this.tellOld();
      return;
    }
    const { message } = read;
    if (!this.spec.takes.includes(message.t) || isOwn(this.own, message.f) || !this.isNew(message)) return;
    try { this.spec.read(message); } catch (error) { this.hub.report(error); }
  }
  private isNew({ m, f }: Message): boolean {
    const now = this.hub.now();
    for (const [one, until] of this.seen) { if (until > now) break; this.seen.delete(one); }
    if (this.seen.has(m)) return false;
    if (now - this.countedFrom >= MINUTE || now < this.countedFrom) { this.count = 0; this.from.clear(); this.countedFrom = now; }
    const from = (this.from.get(f) ?? 0) + 1;
    if (from > PER_SENDER || ++this.count > PER_MINUTE) return false;
    this.from.set(f, from);
    this.seen.set(m, now + REMEMBERED);
    return true;
  }
  private tellOld(): void {
    const now = this.hub.now();
    if (!this.spec.answersOld || !this.sender || Math.abs(now - this.toldOld) < MINUTE) return;
    this.toldOld = now;
    void this.send({ t: 'old' });
  }

  /** Ends it at once: what is still under way does not go out any more. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.inbox?.remove(this);
    this.ups.clear();
    for (const stop of [...this.underWay, ...this.timers]) stop();
    for (const run of this.ends) run();
    this.ended();
  }
}
