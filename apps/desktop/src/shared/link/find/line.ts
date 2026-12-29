// One line to one public relay (29.12.2026). These are other people's free servers, so this is the one place that keeps to their
// limits: one event a second, a pause when a relay asks for one, no second try for ten minutes where it refuses, and longer and
// longer waits before the next dial. What a line forgets when it breaks (what it listened on, what was not confirmed) goes back to
// whoever gave it; how long to wait stays known for as long as the app runs.
// Seen at the 70 relays (29.12.2026): 17 do not say when a request stands (EOSE), so one counts as standing after 1.5 s without a no.
// Owns: the socket, its requests and their state, the queue and its pace. Never: which relay is used, topics, seals, who writes.

import { hex, random } from '../../bytes.ts';
import type { Timers } from '../../flow/timers.ts';
import { listenFrame, MAX_FRAME, readEvent, type Event } from './event.ts';

/** A web socket as the library needs it. `ping`: only where the platform has one. */
export interface Socket { send(text: string): void; close(): void; ping?(): void }
export interface SocketEvents { open(): void; text(text: string): void; pong(): void; close(): void }
/** What the library needs from where it runs. */
export interface World {
  /** Opens wss://<host>. Nothing in `on` may run before this returns. */
  dial(host: string, on: SocketEvents): Socket;
  timers: Timers;
  /** Milliseconds since 1970 by the device's own clock. */
  now(): number;
  /** The seconds since 1970 in the `Date` header of https://<host>/; a page in a browser cannot read it and leaves it out. */
  date?(host: string): Promise<number | undefined>;
  /** What a reader of messages threw: a fault of the app, never of the one who sent. */
  report?(error: unknown): void;
}

export interface Item {
  /** 0 goes before 1, 1 before 2. */
  rank: number;
  /** After this moment (world.now) it is not sent any more. */
  until: number;
  /** The event to send; `again`: a new one, the last was refused for its date. */
  make(again: boolean): Promise<Event>;
  /** It went out on this line. */
  left(): void;
  /** The line broke or refused before the relay confirmed it. */
  back(line: Line): void;
}
export interface LineOwner {
  world: World;
  /** Something changed that a choice of lines may depend on. */
  changed(): void;
  event(line: Line, topic: string, content: string): void;
  /** A dial ended: did the line open? */
  dialed(opened: boolean): void;
  /** False while the device seems to be without a network. */
  mayDial(): boolean;
  /** A relay did not like the date of an event: resolves when the clock was looked at. */
  dateRefused(): Promise<void>;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const GAP = 1 * SECOND;
const DIAL_FOR = 10 * SECOND;
/** An opening line keeps the place of a standing one for this long, then the next relay is tried beside it. */
const SLOW_AFTER = 3 * SECOND;
const STANDS_AFTER = 1.5 * SECOND;
const PAUSE = 10 * SECOND;
const REFUSED_FOR = 10 * MINUTE;
/** Without a reason we know it may be a mood of the relay: a short wait first, the full one when it goes on. */
const CLOSED_FOR = [1, 3, 10].map((one) => one * MINUTE);
const WAITS = [5, 15, 45, 135, 300].map((one) => one * SECOND);
/** A line that stood this long was a good one: its next wait is the shortest again. */
const GOOD_AFTER = 5 * MINUTE;
const PING_EVERY = 60 * SECOND;
const PONG_IN = 10 * SECOND;
const MOST_WAITING = 64;
const MOST_UNCONFIRMED = 32;
/** Topics in one request: 8 filters of 100, since some relays take ten filters at most. */
const PER_REQUEST = 800;
/** Events of one topic that are opened a minute; the rest is dropped unread, the line stays. */
const PER_TOPIC = 600;

const REFUSES = /^(blocked|restricted|auth-required|pow|banned)/i;
const BAD_DATE = /created_at|creation date|expired|in the future|too (early|late|old)/i;
const TOO_FAST = /rate.?limit|too (fast|many)|slow down/i;
/** Said without naming a request, while one waits for its answer. */
const NOT_SERVED = /block|restrict|auth|denied|not (allowed|supported)|unsupported|invalid|too many (sub|filter)/i;

const newName = (): string => hex(random(8));
/** `name`: what the relay calls it. A new one per connection: the same for days would tell it that two addresses are one device. */
interface Request { name: string; topics: ReadonlySet<string>; key: string; stands: boolean; since: number }
export type LineState = 'good' | 'coming' | 'slow' | 'free' | 'no';

export class Line {
  readonly host: string;
  private readonly owner: LineOwner;
  private readonly holders = new Set<object>();
  private readonly requests = new Map<object, Request[]>();
  private socket: Socket | undefined;
  private up = false;
  private dialedAt = 0;
  private openedAt = 0;
  private fails = 0;
  private dialFrom = 0;
  private readFrom = 0;
  private writeFrom = 0;
  private closes = 0;
  private sendFrom = 0;
  private queue: Item[] = [];
  private writing = false;
  private readonly unconfirmed = new Map<string, Item>();
  private readonly again = new WeakSet<Item>();
  private pingedAt = 0;
  private pongBy = 0;
  private readonly timers = new Set<unknown>();
  private sendTimer: unknown;
  private counts = new Map<string, number>();
  private countedFrom = 0;

  constructor(host: string, owner: LineOwner) { this.host = host; this.owner = owner; }

  // ---------------------------------------------------------------- what a chooser asks

  /** How this line stands for one who wants to listen, or else to send. */
  state(holder: object, listens: boolean): LineState {
    const now = this.owner.world.now();
    if (now < (listens ? this.readFrom : this.writeFrom)) return 'no';
    if (!this.socket && (now < this.dialFrom || !this.owner.mayDial())) return 'no';
    if (!this.socket || !this.holders.has(holder)) return 'free';
    if (this.up) return !listens || this.stands(holder) ? 'good' : 'coming';
    return now - this.dialedAt < SLOW_AFTER ? 'coming' : 'slow';
  }
  isUp(): boolean { return this.up; }
  /** There is room for a message of this rank; what waits for room is the sender's to keep. */
  takes(rank: number): boolean { return this.queue.length < MOST_WAITING || this.queue[this.queue.length - 1]!.rank > rank; }

  // ---------------------------------------------------------------- holding

  /** The line is open while somebody holds it. */
  hold(holder: object): void {
    this.holders.add(holder);
    if (!this.socket) this.dial();
  }
  release(holder: object): void {
    this.holders.delete(holder);
    if (!this.holders.size) this.shut();
  }
  /** A new line at once, without the waits of the old one: another network, the device was asleep or its clock was set. */
  renew(): void {
    this.shut();
    this.forget();
    this.readFrom = this.writeFrom = this.closes = 0;
    if (this.sendFrom - this.owner.world.now() > PAUSE) this.sendFrom = 0;
  }
  /** The waits before the next dial start from the beginning. */
  forget(): void { this.fails = 0; this.dialFrom = 0; }

  private dial(): void {
    const { world } = this.owner;
    this.dialedAt = world.now();
    let mine: Socket | undefined;
    const current = (): boolean => mine !== undefined && this.socket === mine;
    try {
      mine = world.dial(this.host, {
        open: () => { if (current() && !this.up) this.opened(); },
        text: (text) => { if (current()) { this.pongBy = 0; this.heard(text); } },
        pong: () => { if (current()) this.pongBy = 0; },
        close: () => { if (current()) this.lost(); },
      });
    } catch { this.failed(); return; }
    this.socket = mine;
    this.later(() => this.owner.changed(), SLOW_AFTER);
    this.later(() => { if (!this.up) this.lost(); }, DIAL_FOR);
  }
  private opened(): void {
    this.up = true;
    this.openedAt = this.pingedAt = this.owner.world.now();
    this.owner.dialed(true);
    for (const [who, list] of this.requests) for (const one of list) { one.name = newName(); this.ask(who, one); }
    this.pump();
    this.owner.changed();
  }
  private lost(): void {
    if (this.up && this.owner.world.now() - this.openedAt >= GOOD_AFTER) this.fails = 0;
    const opened = this.up;
    this.shut();
    this.failed(opened);
  }
  private failed(opened = false): void {
    const wait = WAITS[Math.min(this.fails++, WAITS.length - 1)]!;
    this.dialFrom = this.owner.world.now() + wait * (0.8 + Math.random() * 0.4);
    if (!opened) this.owner.dialed(false);
    this.owner.changed();
  }
  private shut(): void {
    const { socket } = this;
    this.socket = undefined;
    this.up = false;
    this.pongBy = 0;
    for (const handle of this.timers) this.owner.world.timers.clear(handle);
    this.timers.clear();
    this.sendTimer = undefined;
    for (const list of this.requests.values()) for (const one of list) one.stands = false;
    const items = [...this.unconfirmed.values(), ...this.queue];
    this.unconfirmed.clear();
    this.queue = [];
    for (const item of items) item.back(this);
    try { socket?.close(); } catch { /* it is closed */ }
  }
  /** Runs once, unless the line breaks before. */
  private later(run: () => void, ms: number): unknown {
    const handle = this.owner.world.timers.set(() => { this.timers.delete(handle); run(); }, ms);
    this.timers.add(handle);
    return handle;
  }

  /** Every few seconds, while somebody holds a line: a line that does not answer a ping is a dead one. */
  tick(): void {
    if (!this.up || !this.socket?.ping) return;
    const now = this.owner.world.now();
    if (this.pongBy && now > this.pongBy) { this.lost(); return; }
    if (now - this.pingedAt < PING_EVERY) return;
    this.pingedAt = now;
    this.pongBy = now + PONG_IN;
    try { this.socket.ping(); } catch { this.lost(); }
  }

  // ---------------------------------------------------------------- listening

  /** Listens for `who` on exactly these topics; only a request whose topics changed goes out again. */
  listen(who: object, topics: readonly string[]): void {
    const old = this.requests.get(who) ?? [];
    const list: Request[] = [];
    for (let at = 0; at < topics.length; at += PER_REQUEST) {
      const some = topics.slice(at, at + PER_REQUEST);
      const key = some.join();
      const before = old[list.length];
      list.push(before?.key === key ? before : { name: before?.name ?? newName(), topics: new Set(some), key, stands: before?.stands ?? false, since: before?.since ?? 0 });
    }
    this.requests.set(who, list);
    if (!this.up) return;
    list.forEach((one, at) => { if (one !== old[at]) this.ask(who, one); });
    this.unsay(old.slice(list.length));
  }
  quiet(who: object): void {
    const list = this.requests.get(who);
    this.requests.delete(who);
    if (this.up && list) this.unsay(list);
  }
  private unsay(list: Request[]): void { for (const { name } of list) this.write(JSON.stringify(['CLOSE', name])); }
  private stands(who: object): boolean {
    const list = this.requests.get(who);
    return !!list?.length && list.every((one) => one.stands);
  }
  private ask(who: object, one: Request): void {
    this.write(listenFrame(one.name, [...one.topics]));
    this.later(() => { if (this.requests.get(who)?.includes(one)) this.standing(one); }, STANDS_AFTER);
  }
  private standing(one: Request | undefined): void {
    if (!one || one.stands) return;
    one.stands = true;
    one.since = this.owner.world.now();
    this.owner.changed();
  }
  private find(is: (one: Request) => boolean): Request | undefined {
    for (const list of this.requests.values()) for (const one of list) if (is(one)) return one;
    return undefined;
  }

  // ---------------------------------------------------------------- sending

  /** Into the queue; with too many in it the last one goes back: it matters least and would wait longest. */
  push(item: Item): void {
    const at = this.queue.findIndex((one) => one.rank > item.rank);
    this.queue.splice(at < 0 ? this.queue.length : at, 0, item);
    if (this.queue.length > MOST_WAITING) this.queue.pop()!.back(this);
    this.pump();
  }
  private pump(): void {
    const now = this.owner.world.now();
    this.queue = this.queue.filter((one) => one.until > now);
    if (!this.up || this.writing || !this.queue.length || now < this.writeFrom) return;
    const wait = this.sendFrom - now;
    if (wait > 0) {
      this.sendTimer ??= this.later(() => { this.sendTimer = undefined; this.pump(); }, wait);
      return;
    }
    void this.sendOne(this.queue.shift()!);
  }
  private async sendOne(item: Item): Promise<void> {
    const { socket } = this;
    this.writing = true;
    try {
      const { id, frame } = await item.make(this.again.has(item));
      if (this.socket !== socket || !this.up) { item.back(this); return; }
      if (item.until <= this.owner.world.now()) return;
      this.unconfirmed.set(id, item);
      if (this.unconfirmed.size > MOST_UNCONFIRMED) this.unconfirmed.delete(this.unconfirmed.keys().next().value!);
      this.write(frame);
      this.sendFrom = Math.max(this.sendFrom, this.owner.world.now() + GAP);
      item.left();
    } finally {
      this.writing = false;
      if (this.queue.length >= MOST_WAITING - 1) this.owner.changed();
      this.pump();
    }
  }
  private write(frame: string): void { try { this.socket?.send(frame); } catch { /* its close comes */ } }

  // ---------------------------------------------------------------- what the relay says

  private heard(text: string): void {
    if (text.length > MAX_FRAME) return;
    let said: unknown;
    try { said = JSON.parse(text); } catch { return; }
    if (!Array.isArray(said)) return;
    const [what, id, value, reason] = said as unknown[];
    if (what === 'EVENT') {
      const event = readEvent(value);
      const topic = event?.topics.find((name) => this.find(({ topics }) => topics.has(name)));
      if (topic !== undefined && this.counted(topic)) this.owner.event(this, topic, event!.content);
    } else if (what === 'EOSE') this.standing(this.find(({ name }) => name === id));
    else if (what === 'CLOSED') {
      const one = this.find(({ name }) => name === id);
      if (one) this.noReading(String(value), one);
    } else if (what === 'OK') this.answered(String(id), value === true, String(reason ?? ''));
    else if (what === 'NOTICE') {
      const waiting = NOT_SERVED.test(String(id)) && this.find(({ stands }) => !stands);
      if (waiting) this.noReading(String(id), waiting);
      else if (TOO_FAST.test(String(id))) this.pause();
    }
  }
  /** Counted per relay and before anything is opened, so a flood on one relay does not cost the knock that comes over another. */
  private counted(topic: string): boolean {
    const now = this.owner.world.now();
    if (now - this.countedFrom >= MINUTE || now < this.countedFrom) { this.counts = new Map(); this.countedFrom = now; }
    const count = (this.counts.get(topic) ?? 0) + 1;
    if (count > PER_TOPIC) return false;
    this.counts.set(topic, count);
    return true;
  }
  private noReading(reason: string, one: Request): void {
    const now = this.owner.world.now();
    if (one.stands && now - one.since >= GOOD_AFTER) this.closes = 0;
    this.readFrom = now + (REFUSES.test(reason) ? REFUSED_FOR : CLOSED_FOR[Math.min(this.closes++, CLOSED_FOR.length - 1)]!);
    this.owner.changed();
  }
  private answered(id: string, taken: boolean, reason: string): void {
    const item = this.unconfirmed.get(id);
    if (!item) return;
    this.unconfirmed.delete(id);
    if (taken || /^duplicate/i.test(reason)) return;
    if (TOO_FAST.test(reason)) { this.pause(); this.push(item); return; }
    if (BAD_DATE.test(reason) && !this.again.has(item)) {
      this.again.add(item);
      void this.owner.dateRefused().then(() => { if (this.up) this.push(item); else item.back(this); });
      return;
    }
    // Whatever it says, it did not take it: the next relay gets it.
    this.writeFrom = this.owner.world.now() + (REFUSES.test(reason) ? REFUSED_FOR : CLOSED_FOR[0]!);
    const waiting = [item, ...this.queue];
    this.queue = [];
    for (const one of waiting) one.back(this);
    this.owner.changed();
  }
  private pause(): void { this.sendFrom = Math.max(this.sendFrom, this.owner.world.now() + PAUSE); }
}
