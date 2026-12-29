// Public relays inside the test process, on a time that only moves when the test moves it (29.12.2026).
// Owns: the fake time, relays with their bad days, two devices over them. Never: assertions.

import { randomBytes } from 'node:crypto';
import type { Timers } from '../../../src/shared/flow/timers.ts';
import { Finder } from '../../../src/shared/link/find/finder.ts';
import type { SocketEvents, World } from '../../../src/shared/link/find/line.ts';
import type { Body, Message } from '../../../src/shared/link/find/messages.ts';
import type { Way, WaySpec } from '../../../src/shared/link/find/way.ts';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const bytes = (n: number): Uint8Array<ArrayBuffer> => new Uint8Array(randomBytes(n));
export const number = (): string => randomBytes(8).toString('hex');
export const ALL: readonly Body['t'][] = ['hello', 'offer', 'answer', 'ask', 'take', 'meet', 'got', 'old', 'say'];

/** WebCrypto works in threads: how many of its jobs are under way. */
let working = 0;
for (const name of ['digest', 'encrypt', 'decrypt', 'importKey', 'exportKey', 'generateKey', 'deriveBits', 'deriveKey', 'sign', 'verify'] as const) {
  const real = (crypto.subtle[name] as (...args: never[]) => unknown).bind(crypto.subtle) as (...args: unknown[]) => Promise<unknown>;
  Object.defineProperty(crypto.subtle, name, { value: (...args: unknown[]) => { working++; return real(...args).finally(() => { working--; }); } });
}
/** Lets every promise and every job under way come to its end; the time stands still meanwhile. */
async function settle(): Promise<void> {
  for (let still = 0; still < 2; still = working ? 0 : still + 1) await new Promise((resolve) => setImmediate(resolve));
}
export class FakeTime {
  /** Half past the hour, so no test meets a change of topics by accident. */
  at = Date.UTC(2027, 0, 1, 10, 30);
  private readonly waiting = new Map<number, { at: number; run(): void }>();
  private next = 1;
  readonly timers: Timers = {
    set: (run, ms) => { this.waiting.set(this.next, { at: this.at + ms, run }); return this.next++; },
    clear: (handle) => { this.waiting.delete(handle as number); },
  };
  async advance(ms: number): Promise<void> {
    const end = this.at + ms;
    await settle();
    for (;;) {
      let first: [number, { at: number; run(): void }] | undefined;
      for (const one of this.waiting) if (one[1].at <= end && (!first || one[1].at < first[1].at)) first = one;
      if (!first) break;
      this.at = Math.max(this.at, first[1].at);
      this.waiting.delete(first[0]);
      first[1].run();
      await settle();
    }
    this.at = end;
  }
  /** The device slept: time went on and no timer ran. */
  sleep(ms: number): void { this.at += ms; for (const one of this.waiting.values()) one.at += ms; }
}

interface Conn { on: SocketEvents; device: string; subs: Map<string, Set<string>>; open: boolean }

export class FakeRelay {
  readonly host: string;
  down = false;
  /** Why it takes no event, as a relay would say it. */
  refuses: string | undefined;
  /** Says OK and passes nothing on. */
  loses = false;
  /** How often and how late it passes an event on. */
  times = 1;
  delay = 20;
  /** Ends every request a moment after it stood. */
  closes = false;
  /** Every request it got: when, from whom, for which topics. */
  readonly asked: { at: number; device: string; topics: string[]; name: string }[] = [];
  /** Seconds its web server's date is off. */
  lies = 0;
  /** Reads nothing any more, but the line does not close. */
  dead = false;
  /** Takes a dial and never opens the line. */
  silent = false;
  readonly conns = new Set<Conn>();
  /** Dials that neither opened nor were given up. */
  readonly dialing = new Set<Conn>();
  readonly sent: { at: number; topic: string; device: string; date: number }[] = [];
  private readonly time: FakeTime;

  constructor(host: string, time: FakeTime) { this.host = host; this.time = time; }

  take(conn: Conn, text: string): void {
    if (this.dead) return;
    const [what, id, ...rest] = JSON.parse(text) as [string, never, ...{ '#p': string[] }[]];
    const say = (...said: unknown[]): void => { this.time.timers.set(() => { if (this.conns.has(conn)) conn.on.text(JSON.stringify(said)); }, this.delay); };
    if (what === 'REQ') {
      const topics = rest.flatMap((one) => one['#p']);
      this.asked.push({ at: this.time.at, device: conn.device, topics, name: id });
      conn.subs.set(id, new Set(topics));
      say('EOSE', id);
      if (this.closes) { conn.subs.delete(id); say('CLOSED', id, 'error: not now'); }
    }
    if (what === 'CLOSE') conn.subs.delete(id);
    if (what !== 'EVENT') return;
    const event = id as { id: string; created_at: number; tags: string[][] };
    const topic = event.tags[0]![1]!;
    this.sent.push({ at: this.time.at, topic, device: conn.device, date: event.created_at });
    say('OK', event.id, this.refuses === undefined, this.refuses ?? '');
    if (this.refuses === undefined && !this.loses) for (let i = 0; i < this.times; i++) this.pass(topic, event);
  }
  /** `only`: just to this device; two sides of a pair listen on the same topic and may stand at the same relay. */
  pass(topic: string, event: unknown, only?: string): void {
    for (const conn of this.conns) if (!only || conn.device === only) for (const [id, topics] of conn.subs) {
      if (topics.has(topic)) this.time.timers.set(() => { if (this.conns.has(conn)) conn.on.text(JSON.stringify(['EVENT', id, event])); }, this.delay);
    }
  }
  /** Goes down: every line to it breaks. */
  fall(): void {
    this.down = true;
    for (const conn of [...this.conns]) { this.conns.delete(conn); conn.on.close(); }
  }
  listeners(): string[] { return [...this.conns].filter((one) => one.subs.size).map((one) => one.device); }
}

/** `behind`: how much this device's clock is off, in milliseconds; `cut`: relays it cannot reach; `own`: its secret. */
export interface Spec { behind?: number; cut?: Set<string>; own?: Uint8Array<ArrayBuffer> }

export class Net {
  readonly time = new FakeTime();
  readonly relays: FakeRelay[];
  readonly finders: Finder[] = [];
  constructor(count = 12) { this.relays = Array.from({ length: count }, (_, at) => new FakeRelay(`r${at}.test`, this.time)); }
  get hosts(): string[] { return this.relays.map(({ host }) => host); }
  relay(host: string): FakeRelay { return this.relays.find((one) => one.host === host)!; }

  /** What the test changes in `spec` later counts from then on. */
  world(device: string, spec: Spec = {}): World {
    const { time } = this;
    const { cut = new Set<string>() } = spec;
    return {
      timers: time.timers,
      now: () => time.at - (spec.behind ?? 0),
      date: async (host) => (this.relay(host).down || cut.has(host) ? undefined : Math.floor(time.at / SECOND) + this.relay(host).lies),
      dial: (host, on) => {
        const relay = this.relay(host);
        const conn: Conn = { on, device, subs: new Map(), open: true };
        relay.dialing.add(conn);
        time.timers.set(() => {
          if (!conn.open || relay.silent) return;
          relay.dialing.delete(conn);
          if (relay.down || cut.has(host)) { on.close(); return; }
          relay.conns.add(conn);
          on.open();
        }, 30);
        return {
          send: (text) => { if (relay.conns.has(conn)) relay.take(conn, text); },
          close: () => { conn.open = false; relay.dialing.delete(conn); relay.conns.delete(conn); },
          ping: () => { if (!relay.dead) time.timers.set(() => on.pong(), 20); },
        };
      },
    };
  }
  finder(device: string, spec?: Spec): Finder {
    const finder = new Finder(this.world(device, spec), this.hosts, spec?.own);
    this.finders.push(finder);
    return finder;
  }
  stop(): void { for (const one of this.finders) one.stop(); }
}

export interface Side { way: Way; heard: Message[]; f: string; place: Uint8Array<ArrayBuffer> }
/** Two devices with one root, a and b, a with the smaller number; `read` gets what comes in beside `heard`. */
export function pair(one: Finder, other: Finder, read: { a?(m: Message): void; b?(m: Message): void } = {}, extra: Partial<WaySpec> = {}): { a: Side; b: Side; root: Uint8Array<ArrayBuffer> } {
  const root = bytes(32);
  const places = [bytes(32), bytes(32)] as const;
  const side = (finder: Finder, mine: 0 | 1, also?: (m: Message) => void): Side => {
    const heard: Message[] = [];
    const way = finder.way({ root, mine: places[mine], theirs: places[1 - mine], takes: ALL, read: (m) => { heard.push(m); also?.(m); }, ...extra });
    return { way, heard, f: way.f, place: places[mine]! };
  };
  for (;;) {
    const [a, b] = [side(one, 0, read.a), side(other, 1, read.b)];
    if (a.f < b.f) return { a, b, root };
    a.way.close();
    b.way.close();
  }
}
export const hello = (): { t: 'hello'; n: string; relays: number } => ({ t: 'hello', n: randomBytes(16).toString('hex'), relays: 1 });
