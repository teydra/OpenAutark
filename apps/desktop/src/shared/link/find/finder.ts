// Finding another device over public relays (29.12.2026): the app has one Finder, and every way to another device goes through it,
// so one line per relay serves all of them. Use:
//   const finder = new Finder(world, relays, own);
//   const way = finder.way({ root, mine, theirs, takes, read });   // listens from now on
//   await way.send({ t: 'hello', ... });                       // goes out once an answer could arrive
// knock.ts says when to send, tries.ts turns messages into one direct connection, pieces.ts carries longer words.
// Owns: the lines, inboxes and senders of the app, their common tick, what happens without a network or after sleep. Never: what a
// message means, who the other side is, how two devices connect directly.

import { hex, random, type Bytes } from '../../bytes.ts';
import { Clock } from './clock.ts';
import { Line, type LineOwner, type LineState, type World } from './line.ts';
import { Inbox, Sender, type Hub } from './walk.ts';
import { Way, type WaySpec } from './way.ts';

const TICK = 5000;
/** A tick that comes this much too late: the device was asleep, and its lines are dead without knowing it. */
const ASLEEP = 20_000;
/** So many dials in a row that failed, with no line open: it is the network, not the relays. */
const NO_NETWORK = 6;
const REST = 5000;
const LONGEST_REST = 60_000;

class Center implements Hub, LineOwner {
  readonly world: World;
  readonly relays: readonly string[];
  readonly clock: Clock;
  private readonly lines = new Map<string, Line>();
  private readonly inboxes = new Map<string, Inbox>();
  private readonly senders = new Map<string, Sender>();
  private readonly timers = new Set<unknown>();
  private failed = 0;
  private rests = 0;
  private restsUntil = 0;
  private walking = false;
  private ticking = false;
  private tickedAt = 0;
  stopped = false;

  constructor(world: World, relays: readonly string[]) {
    this.world = world;
    this.relays = relays;
    this.clock = new Clock(world, relays, (away) => { for (const one of this.inboxes.values()) void one.refresh(away); this.changed(); });
  }
  now(): number { return this.world.now(); }
  report(error: unknown): void { this.world.report?.(error); }
  later(run: () => void, ms: number): () => void {
    if (this.stopped) return () => {};
    const handle = this.world.timers.set(() => { this.timers.delete(handle); run(); }, ms);
    this.timers.add(handle);
    return () => { if (this.timers.delete(handle)) this.world.timers.clear(handle); };
  }
  line(host: string): Line {
    let line = this.lines.get(host);
    if (!line) this.lines.set(host, line = new Line(host, this));
    return line;
  }
  inbox(place: Bytes): Inbox { return this.at(this.inboxes, place, () => new Inbox(this, place)); }
  sender(place: Bytes): Sender { return this.at(this.senders, place, () => new Sender(this, place)); }
  private at<T>(map: Map<string, T>, place: Bytes, make: () => T): T {
    const name = hex(place);
    let one = map.get(name);
    if (!one) map.set(name, one = make());
    if (!this.ticking) { this.ticking = true; this.tickedAt = this.now(); this.later(() => this.tick(), TICK); void this.clock.check(true); }
    return one;
  }

  changed(): void {
    if (this.walking || this.stopped) return;
    this.walking = true;
    void Promise.resolve().then(() => { this.walking = false; if (!this.stopped) this.walk(); });
  }
  private walk(): void {
    // Who listens goes first: what a sender holds back until an answer could arrive then leaves in the same round.
    for (const [name, one] of this.inboxes) { one.step(); if (one.empty()) this.inboxes.delete(name); }
    for (const [name, one] of this.senders) { one.step(); if (one.empty()) this.senders.delete(name); }
  }
  private tick(): void {
    const now = this.now();
    const gone = now - this.tickedAt;
    this.tickedAt = now;
    this.ticking = this.inboxes.size > 0 || this.senders.size > 0;
    if (!this.ticking) return;
    this.later(() => this.tick(), TICK);
    if (gone < 0 || gone > TICK + ASLEEP) { this.renew(); return; }
    for (const line of this.lines.values()) line.tick();
    for (const one of this.inboxes.values()) one.tick();
    if (this.clock.due() && this.anyUp()) void this.clock.check(true);
    this.changed();
  }
  private anyUp(): boolean { return [...this.lines.values()].some((line) => line.isUp()); }

  event(_: Line, topic: string, content: string): void { for (const one of this.inboxes.values()) one.heard(topic, content); }
  async dateRefused(): Promise<void> { await this.clock.check(); }
  mayDial(): boolean { return this.now() >= this.restsUntil; }
  dialed(opened: boolean): void {
    if (opened) { this.failed = this.rests = 0; return; }
    if (++this.failed < NO_NETWORK || this.anyUp()) return;
    this.failed = 0;
    this.restsUntil = this.now() + Math.min(LONGEST_REST, REST * 2 ** this.rests++);
    for (const line of this.lines.values()) line.forget();
  }
  renew(): void {
    if (this.stopped || (!this.inboxes.size && !this.senders.size)) return;
    this.failed = this.rests = this.restsUntil = 0;
    for (const line of this.lines.values()) line.renew();
    for (const one of this.inboxes.values()) one.renew();
    for (const one of this.senders.values()) one.renew();
    void this.clock.check(true);
    this.changed();
  }
  state(): FinderState {
    const list = (walks: Map<string, Inbox | Sender>): { host: string; state: LineState }[][] => [...walks.values()].map((one) => one.using());
    return { open: [...this.lines.values()].filter((line) => line.isUp()).map(({ host }) => host), listens: list(this.inboxes), sends: list(this.senders), clockBehind: this.clock.difference() };
  }
  stop(): void {
    this.stopped = true;
    for (const handle of this.timers) this.world.timers.clear(handle);
    this.timers.clear();
    for (const line of this.lines.values()) line.renew();
  }
}

/** For a page that shows how finding works right now; it names relays, never topics or devices. */
export interface FinderState {
  open: string[];
  listens: { host: string; state: LineState }[][];
  sends: { host: string; state: LineState }[][];
  clockBehind: number;
}

export class Finder {
  private readonly center: Center;
  private readonly ways = new Map<string, Way>();
  private readonly own: Bytes;

  /**
   * `relays`: relays-v1.json. Nothing is dialed before the first way. `own`: 32 secret bytes only this device has, the same after a
   * restart; by them it knows its own messages again when a relay plays them back. Left out, only those of this run.
   */
  constructor(world: World, relays: readonly string[], own: Bytes = random(32)) { this.center = new Center(world, relays); this.own = own; }

  /** A way to another device; it listens until it is closed. One root has one way at a time: a second would answer the same knock. */
  way(spec: WaySpec): Way {
    if (this.center.stopped) throw new Error('the finder has stopped');
    const { center, ways } = this;
    const { mine, theirs } = spec;
    const name = hex(spec.root);
    if (ways.has(name)) throw new Error('a way with this root is open');
    const way = new Way(spec, this.own, center, mine && center.inbox(mine), theirs && (() => center.sender(theirs)), () => ways.delete(name));
    ways.set(name, way);
    return way;
  }
  /** Seconds since 1970, corrected where the device's clock is wrong. */
  seconds(): number { return this.center.clock.seconds(); }
  /** The network changed or the device woke up: all lines anew, at once. */
  renew(): void { this.center.renew(); }
  state(): FinderState { return this.center.state(); }
  stop(): void {
    for (const way of [...this.ways.values()]) way.close();
    this.center.stop();
  }
}
