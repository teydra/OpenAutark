// What the windows of this PC's other companies see of friends (29.12.2026). Each company is a process of its own, and one of them
// speaks for My ID; only that one knows who asks, what rings and which step of a call came. It writes that to one small file, the
// others look at it. The friends and lines themselves they read where they lie (store.ts, lines.ts).
// - The file is about now: a step of a call stands in it for as long as it is worth something, and closing empties it.
// - One that was left by a crash does no harm: every entry says until when it holds, or is a count that is only compared.
// Owns: that file, writing and watching it. Never: a decision, anything that has to survive a restart.

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Logger } from '../../contracts.ts';
import { FRIEND_RING_MS, type FriendCalled, type Friends } from '../../../shared/model/friends.ts';
import type { Timers } from '../../flow/timers.ts';

export type Live = Pick<Friends, 'adding' | 'asking' | 'added'>;
interface Board {
  live: Live;
  /** Another value than before: friends, names, unread counts or `live` changed. */
  rev: number;
  /** By friend: another value than before means other lines. */
  lines: Record<string, number>;
  rings: { until: number; step: FriendCalled }[];
  calls: { n: number; at: number; step: FriendCalled }[];
}
const EMPTY: Board = { live: {}, rev: 0, lines: {}, rings: [], calls: [] };
/** While another program holds the file, the next try. */
const AGAIN_MS = 100;
const TRIES = 20;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function readBoard(file: string): Board {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isRecord(value)) return EMPTY;
    const { live, rev, lines, rings, calls } = value as Partial<Board>;
    return { live: live ?? {}, rev: rev ?? 0, lines: lines ?? {}, rings: rings ?? [], calls: calls ?? [] };
  } catch { return EMPTY; } // nobody speaks yet, or it is being replaced this moment
}

const newest = ({ calls }: Board, known: number): number => Math.max(known, ...calls.map(({ n }) => n));

/** The writing end, in the process that speaks. */
export class BoardOut {
  readonly #file: string;
  readonly #now: () => number;
  readonly #timers: Timers;
  readonly #log: Pick<Logger, 'warn'>;
  readonly #live: () => Live;
  readonly #rings: () => FriendCalled[];
  /** Counts go on from the clock, so those of the process before never come again. */
  #count: number;
  #rev = 0;
  readonly #lines: Record<string, number> = {};
  #calls: Board['calls'] = [];
  readonly #rang = new Map<string, number>();
  #timer: ReturnType<Timers['set']> | undefined;
  #closed = false;

  constructor(file: string, { now, timers, log, live, rings }: { now(): number; timers: Timers; log: Pick<Logger, 'warn'>; live(): Live; rings(): FriendCalled[] }) {
    this.#file = file; this.#now = now; this.#timers = timers; this.#log = log; this.#live = live; this.#rings = rings;
    this.#count = now();
  }

  changed(): void { this.#rev = ++this.#count; this.#soon(); }
  wrote(friend: string): void { this.#lines[friend] = ++this.#count; this.changed(); }
  called(step: FriendCalled): void {
    const now = this.#now();
    if (step.do === 'ring') this.#rang.set(step.call, now + FRIEND_RING_MS);
    this.#calls = [...this.#calls.filter(({ at }) => at > now - FRIEND_RING_MS), { n: ++this.#count, at: now, step }];
    this.#soon();
  }

  close(): void {
    this.#closed = true;
    this.#timers.clear(this.#timer);
    try { fs.rmSync(this.#file, { force: true }); } catch { /* what stands there ends by itself */ }
  }

  /** What happens in one go is written once. */
  #soon(): void {
    if (this.#timer !== undefined || this.#closed) return;
    this.#timer = this.#timers.set(() => { this.#timer = undefined; this.#write(TRIES); }, 0);
  }
  #write(tries: number): void {
    const rings = this.#rings().map((step) => ({ until: this.#rang.get(step.call) ?? 0, step }));
    for (const call of this.#rang.keys()) if (!rings.some(({ step }) => step.call === call)) this.#rang.delete(call);
    const board: Board = { live: this.#live(), rev: this.#rev, lines: this.#lines, rings, calls: this.#calls };
    try {
      fs.mkdirSync(path.dirname(this.#file), { recursive: true });
      const next = `${this.#file}.tmp`;
      fs.writeFileSync(next, JSON.stringify(board), { mode: 0o600 });
      fs.renameSync(next, this.#file);
    } catch (error) {
      if (tries > 1) this.#timer = this.#timers.set(() => { this.#timer = undefined; this.#write(tries - 1); }, AGAIN_MS);
      else this.#log.warn('My ID: the other windows do not hear about friends just now', { error: String(error) });
    }
  }
}

export interface Seen {
  changed(): void;
  wrote(friend: string): void;
  called(step: FriendCalled): void;
}

/** The reading end, in every process. */
export class BoardIn {
  readonly #file: string;
  readonly #now: () => number;
  readonly #everyMs: number;
  readonly #seen: Seen;
  /** While this process speaks itself it told its own window already. */
  readonly #speaks: () => boolean;
  #last: Board;
  /** The newest step told here. A file that could not be read for a moment must not bring the old ones again. */
  #step: number;
  #fastUntil = 0;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(file: string, { now, everyMs, speaks, seen }: { now(): number; everyMs: number; speaks(): boolean; seen: Seen }) {
    this.#file = file; this.#now = now; this.#everyMs = everyMs; this.#speaks = speaks; this.#seen = seen;
    this.#last = readBoard(file);
    this.#step = newest(this.#last, 0);
    fs.watchFile(file, { interval: everyMs, persistent: false }, this.#look);
  }

  /** What stands there now and still holds. */
  live(): Live {
    const { adding, asking, added } = readBoard(this.#file).live;
    const now = this.#now();
    return {
      ...(adding && (adding.stop || adding.until > now) ? { adding } : {}), ...(asking && asking.until > now ? { asking } : {}), ...(added ? { added } : {}),
    };
  }
  rings(): FriendCalled[] {
    const now = this.#now();
    return readBoard(this.#file).rings.filter(({ until }) => until > now).map(({ step }) => step);
  }

  /** A call is under way in this window: every step counts now. */
  fast(): void {
    this.#fastUntil = this.#now() + FRIEND_RING_MS;
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      this.#look();
      if (this.#now() > this.#fastUntil) { clearInterval(this.#timer); this.#timer = undefined; }
    }, Math.min(200, this.#everyMs));
    this.#timer.unref();
  }

  stop(): void {
    fs.unwatchFile(this.#file, this.#look);
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  readonly #look = (): void => {
    const [before, next] = [this.#last, readBoard(this.#file)];
    const known = this.#step;
    this.#last = next;
    this.#step = newest(next, known);
    if (this.#speaks()) return;
    const fresh = next.calls.filter(({ n, at }) => n > known && at > this.#now() - FRIEND_RING_MS);
    if (fresh.length) this.fast();
    for (const { step } of fresh) this.#seen.called(step);
    for (const [friend, count] of Object.entries(next.lines)) if (before.lines[friend] !== count) this.#seen.wrote(friend);
    if (before.rev !== next.rev || JSON.stringify(before.live) !== JSON.stringify(next.live)) this.#seen.changed();
  };
}
