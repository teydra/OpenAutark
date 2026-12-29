// Which relays are used for one place (29.12.2026). Both sides sort the same list by the same place, so they walk the same relays
// in the same order: who listens stands at the first STAND that answer, who sends takes the first SEND that answer. So up to two
// of the listener's relays may look dead from the other side and they still meet.
// One walk serves both. It never lets a standing line go before a better one stands, and goes back up by itself: an earlier relay
// that answers again is taken first, and the last one falls out.
// Owns: the choice of lines for one place, its topics (Inbox) or its messages under way (Sender). Never: sockets, seals, retries.

import type { Bytes } from '../../bytes.ts';
import type { Clock } from './clock.ts';
import type { Item, Line, LineState } from './line.ts';
import { hourOf, relayOrder, topics } from './roots.ts';

export const STAND = 3;
export const SEND = 5;
const HOUR = 3600;
/** Topics of several new ways go out in one request. */
const GATHER = 50;
/** A sender keeps its lines this long after its last message: the next one often follows. */
const LINGER = 60_000;

export interface Hub {
  readonly relays: readonly string[];
  readonly clock: Clock;
  now(): number;
  report(error: unknown): void;
  line(host: string): Line;
  /** Walks again, soon. */
  changed(): void;
  /** Runs once after `ms`; what it returns calls it off. */
  later(run: () => void, ms: number): () => void;
}

abstract class Walk {
  protected readonly hub: Hub;
  protected readonly held = new Set<Line>();
  private readonly want: number;
  private order: string[] = [];

  constructor(hub: Hub, place: Bytes, want: number) {
    this.hub = hub;
    this.want = want;
    void relayOrder(place, hub.relays).then((order) => { this.order = order; hub.changed(); });
  }
  protected abstract needed(): boolean;
  protected abstract state(line: Line): LineState;
  protected take(line: Line): void { line.hold(this); }
  protected leave(line: Line): void { line.release(this); }

  /** One walk down the order: keeps what stands, tries what is missing, lets go of what is not needed any more. */
  step(): void {
    const keep = new Set<Line>();
    let good = 0;
    let coming = 0;
    for (const host of this.needed() ? this.order : []) {
      if (good >= this.want) break;
      const line = this.hub.line(host);
      let state = this.state(line);
      if (state === 'free') {
        if (good + coming >= this.want) continue;
        this.held.add(line);
        this.take(line);
        state = this.state(line);
      }
      if (state === 'no' || state === 'free') continue;
      keep.add(line);
      if (state === 'good') good++;
      if (state === 'coming') coming++;
    }
    for (const line of [...this.held]) if (!keep.has(line)) { this.held.delete(line); this.leave(line); }
  }
  /** The relays in use, in their order. */
  using(): { host: string; state: LineState }[] {
    return this.order.map((host) => this.hub.line(host)).filter((line) => this.held.has(line)).map((line) => ({ host: line.host, state: this.state(line) }));
  }
}

/** What listens at a place: its root gives the topics, `heard` gets what comes in on one of them. */
export interface Listener { readonly root: Bytes; heard(content: string): void; stood(): void }

/** One place a device listens at, with everything it is awaited on there: all pairs and the door in one request per relay. */
export class Inbox extends Walk {
  private readonly listeners = new Set<Listener>();
  private readonly ready = new Set<Listener>();
  private byTopic = new Map<string, Set<Listener>>();
  private hour = -1;
  private gathering = false;
  private run = 0;
  private stood = false;
  private anew = false;
  /** Not every device of the world asks anew at the full hour. */
  private readonly minute = 2 + Math.floor(Math.random() * 19);

  constructor(hub: Hub, place: Bytes) { super(hub, place, STAND); }

  add(one: Listener): void { this.listeners.add(one); this.gather(); }
  remove(one: Listener): void { this.listeners.delete(one); this.ready.delete(one); this.gather(); }
  empty(): boolean { return !this.listeners.size; }
  protected needed(): boolean { return !this.empty() && this.byTopic.size > 0; }
  protected state(line: Line): LineState { return line.state(this, true); }
  protected override take(line: Line): void { line.listen(this, [...this.byTopic.keys()]); super.take(line); }
  protected override leave(line: Line): void { line.quiet(this); super.leave(line); }

  private gather(): void {
    if (this.gathering) return;
    this.gathering = true;
    this.hub.later(() => { this.gathering = false; void this.refresh(); }, GATHER);
  }
  /** The topics of this hour, the last and the next. `anew`: the time was moved, so nobody could hear what was said until now, and
   * who listens is told again that it stands. */
  async refresh(anew = false): Promise<void> {
    if (anew) this.anew = true;
    const run = ++this.run;
    const seconds = this.hub.clock.seconds();
    const all = [...this.listeners];
    const lists = await Promise.all(all.map((one) => topics(one.root, seconds)));
    if (run !== this.run) return;
    if (this.anew) this.anew = this.stood = false;
    this.hour = hourOf(seconds);
    this.byTopic = new Map();
    lists.forEach((list, at) => { for (const topic of list) this.byTopic.set(topic, (this.byTopic.get(topic) ?? new Set()).add(all[at]!)); });
    for (const line of this.held) line.listen(this, [...this.byTopic.keys()]);
    for (const one of all) if (this.listeners.has(one)) this.ready.add(one);
    this.hub.changed();
  }
  /** After sleep the topics are old ones: no line asks for anything before the new ones are known. */
  renew(): void { this.byTopic = new Map(); void this.refresh(); }
  tick(): void {
    const seconds = this.hub.clock.seconds();
    const late = hourOf(seconds) - this.hour;
    if (this.listeners.size && !this.gathering && (late < 0 || late > 1 || (late === 1 && seconds % HOUR >= this.minute * 60))) this.gather();
  }
  override step(): void {
    super.step();
    const stands = this.stands();
    if (stands && !this.stood) for (const one of this.ready) one.stood();
    this.stood = stands;
  }
  private stands(): boolean { return [...this.held].some((line) => this.state(line) === 'good'); }
  /** An answer to what `one` sends now would arrive. */
  hears(one: Listener): boolean { return this.ready.has(one) && this.stands(); }
  heard(topic: string, content: string): void { for (const one of this.byTopic.get(topic) ?? []) one.heard(content); }
}

/** A message on its way: `mayGo` false holds it back, `gone` holds the relays that got it. */
export interface Outgoing extends Item { mayGo(): boolean; readonly gone: Set<string> }

/** One place this device sends to. */
export class Sender extends Walk {
  private items: Outgoing[] = [];
  private lingers = 0;

  constructor(hub: Hub, place: Bytes) { super(hub, place, SEND); }

  add(item: Outgoing): void {
    this.items.push(item);
    this.lingers = Math.max(this.lingers, item.until + LINGER);
    this.hub.changed();
  }
  /** The device's clock may have been set back: nothing waits longer than it would have. */
  renew(): void {
    const now = this.hub.now();
    for (const one of this.items) one.until = Math.min(one.until, now + LINGER);
    this.lingers = Math.min(this.lingers, now + 2 * LINGER);
  }
  /** Nothing under way and nothing lately. */
  empty(): boolean { return !this.needed() && !this.held.size; }
  protected needed(): boolean { return this.hub.now() < this.lingers; }
  protected state(line: Line): LineState { return line.state(this, false); }
  override step(): void {
    super.step();
    const now = this.hub.now();
    this.items = this.items.filter((one) => one.until > now);
    if (!this.hub.clock.settled) return;
    for (const line of this.held) {
      if (this.state(line) !== 'good') continue;
      for (const item of this.items) if (!item.gone.has(line.host) && line.takes(item.rank) && item.mayGo()) { item.gone.add(line.host); line.push(item); }
    }
  }
}
