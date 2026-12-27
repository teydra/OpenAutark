// How often a plugin may wake the agents in all: one account per plugin, over every chat it writes in and every task it makes,
// changes or ends. Each agent that wakes starts a turn, which costs the person money or quota, so a plugin whose code never
// stops has to come to rest by itself, wherever it writes. The limits of one chat (plugin-guard.ts) stay beside it.
//  - 60 wakes an hour and 200 a day, rolling. It lifts by itself at half the count, like the limit of a chat.
//  - What is counted is the wake itself (WakeQueue.onChange), one for each agent: what wakes nobody costs nothing, however much
//    of it a plugin writes, and a new way to wake somebody is counted without being named here.
//  - A person's line in a chat takes the wakes of that chat out: a plugin a person talks through never runs dry.
//  - Beside the wakes stand how often it gave agents work (rpc/plugin-wakes.ts has that limit) and how often its to-dos rang a
//    person: 20 notices an hour and 60 a day, rolling; those that fall due together are one. Past that a to-do comes without
//    one (tasks/tell.ts).
// It counts by the plugin's id, so neither a new title nor a new start of its code is a way around. Nor is a new start of
// Autark: each count is written to the database as it changes (kv, one row for each account) and read once at the start. All
// plugins of another person's PCs share one account, since only those PCs say which there are (pluginLimitKey). What is older
// than a day falls out, so a row stays small. What a full account means is said where the plugin writes: a line stands and
// wakes nobody (delivery-route.ts), a task call that would wake an agent is refused (rpc/plugin-wakes.ts).
// Owns: these counts and their rows. Never: wakes, refuses, or writes lines.

import type { WakeQueue } from '../contracts/wakes.ts';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

export const PLUGIN_ACCOUNT = { perHour: 60, perDay: 200 } as const;
/** The most its to-dos ring a person. */
export const PLUGIN_RINGS = { perHour: 20, perDay: 60 } as const;

/** The limit an account rests at. */
export type FullAccount = 'hour' | 'day';

/** One agent that woke, and in which chat; without one no line of a person takes it out. */
export interface Woke { at: number; chat?: string }
/** What is kept of a plugin. `gives`: when it gave agents work. `rings`: when a to-do of it rang a person. */
interface Kept { wakes: Woke[]; gives: number[]; rings: number[]; full?: FullAccount }
/** `told`: the chats that say already that the account rests. In memory only: after a restart a chat may say it once more. */
interface Book extends Kept { told: Set<string> }

const KEPT = 'plugin.account';

export class PluginAccount {
  private readonly books = new Map<string, Book>();
  private readonly kv: KvRepo;

  constructor(db: Db) {
    this.kv = new KvRepo(db);
    for (const { key, value } of this.kv.list<Partial<Kept> | undefined>(KEPT)) {
      this.books.set(key, { wakes: value?.wakes ?? [], gives: value?.gives ?? [], rings: value?.rings ?? [], full: value?.full, told: new Set() });
    }
  }

  private open(plugin: string): Book {
    let book = this.books.get(plugin);
    if (!book) this.books.set(plugin, book = { wakes: [], gives: [], rings: [], told: new Set() });
    return book;
  }

  /** Lets go what is older than a day. A time that is still to come, from a clock that ran ahead, is now: it locks for no longer. */
  private tidy(plugin: string, book: Book, now: number): void {
    const ahead = book.wakes.some(({ at }) => at > now) || [...book.gives, ...book.rings].some((at) => at > now);
    if (ahead) {
      for (const woke of book.wakes) woke.at = Math.min(woke.at, now);
      book.gives = book.gives.map((at) => Math.min(at, now));
      book.rings = book.rings.map((at) => Math.min(at, now));
    }
    book.wakes = book.wakes.filter(({ at }) => now - at < DAY);
    book.gives = book.gives.filter((at) => now - at < DAY);
    book.rings = book.rings.filter((at) => now - at < DAY);
    if (ahead) this.keep(plugin, book, now);
  }

  private keep(plugin: string, book: Book, now: number): void {
    const { wakes, gives, rings, full } = book;
    if (wakes.length || gives.length || rings.length || full) this.kv.set(KEPT, plugin, { wakes, gives, rings, full } satisfies Kept, now);
    else this.kv.delete(KEPT, plugin);
  }

  /** The limit this plugin rests at now; undefined while there is room. */
  full(plugin: string, now: number): FullAccount | undefined {
    const book = this.books.get(plugin);
    if (!book) return undefined;
    this.tidy(plugin, book, now);
    const was = book.full;
    const inDay = book.wakes.length;
    const inHour = book.wakes.filter(({ at }) => now - at < HOUR).length;
    if (book.full === 'day' && inDay > PLUGIN_ACCOUNT.perDay / 2) return 'day';
    if (book.full === 'hour' && inHour > PLUGIN_ACCOUNT.perHour / 2) return 'hour';
    book.full = inDay >= PLUGIN_ACCOUNT.perDay ? 'day' : inHour >= PLUGIN_ACCOUNT.perHour ? 'hour' : undefined;
    if (!book.full) book.told.clear();
    if (book.full !== was) this.keep(plugin, book, now);
    return book.full;
  }

  /** Runs `write` and counts every agent that wakes meanwhile, once each, also when it fails after that. Returns those wakes. */
  counting(queue: Pick<WakeQueue, 'onChange'>, plugin: string, now: number, chat: string | undefined, write: () => void): Woke[] {
    const agents = new Set<string>();
    const stop = queue.onChange(({ agentId, dueAt }) => { if (dueAt !== undefined) agents.add(agentId); }); // a cancelled wake has no time
    const woke: Woke[] = [];
    try { write(); } finally {
      stop();
      for (const _agent of agents) woke.push(this.add(plugin, now, chat));
    }
    return woke;
  }

  /** One wake that comes later: of work whose agent is chosen in a moment, or whose time is not here yet. */
  add(plugin: string, now: number, chat?: string): Woke {
    const book = this.open(plugin);
    this.tidy(plugin, book, now);
    const woke: Woke = { at: now, chat };
    book.wakes.push(woke);
    this.keep(plugin, book, now);
    return woke;
  }

  /** These wakes belong to `chat`: a new task's own, known only once the task is there. */
  place(plugin: string, wakes: readonly Woke[], chat: string | undefined, now: number): void {
    for (const woke of wakes) woke.chat = chat;
    if (wakes.length) this.keep(plugin, this.open(plugin), now);
  }

  /** How often it gave agents work within a day. */
  gives(plugin: string, now: number): number {
    const book = this.books.get(plugin);
    if (book) this.tidy(plugin, book, now);
    return book?.gives.length ?? 0;
  }

  /** It gives agents work now. */
  give(plugin: string, now: number): void {
    const book = this.open(plugin);
    book.gives.push(now);
    this.keep(plugin, book, now);
  }

  /** A to-do of it is about to ring a person. 'last': it may, and no other for now. 'quiet': it comes without a notice. */
  ring(plugin: string, now: number): 'ok' | 'last' | 'quiet' {
    const book = this.open(plugin);
    this.tidy(plugin, book, now);
    const inHour = book.rings.filter((at) => now - at < HOUR).length;
    const left = Math.min(PLUGIN_RINGS.perHour - inHour, PLUGIN_RINGS.perDay - book.rings.length);
    if (left <= 0) return 'quiet';
    book.rings.push(now);
    this.keep(plugin, book, now);
    return left === 1 ? 'last' : 'ok';
  }

  /** The work it gave at `at` was not made after all, nor did `woke`, the wake counted for it, come. */
  takeBack(plugin: string, at: number, woke: Woke | undefined, now: number): void {
    const book = this.open(plugin);
    if (woke) book.wakes = book.wakes.filter((other) => other !== woke);
    if (book.gives.includes(at)) book.gives.splice(book.gives.indexOf(at), 1);
    this.keep(plugin, book, now);
  }

  /** Whether this chat has yet to say that the account rests; true once in each rest. */
  tell(plugin: string, chat: string): boolean {
    const told = this.books.get(plugin)?.told;
    if (!told || told.has(chat)) return false;
    told.add(chat);
    return true;
  }

  /** A person wrote in this chat: its wakes leave every account. */
  release(chat: string, now: number): void {
    for (const [plugin, book] of this.books) {
      const others = book.wakes.filter((woke) => woke.chat !== chat);
      if (others.length === book.wakes.length) continue;
      book.wakes = others;
      book.full = undefined; // counted anew: the rest ends unless the others fill it alone
      this.keep(plugin, book, now);
    }
  }
}

const accounts = new WeakMap<Db, PluginAccount>();

/** The one account book of this company, for the lines and the tasks alike. */
export function pluginAccount(s: { db: Db }): PluginAccount {
  let account = accounts.get(s.db);
  if (!account) accounts.set(s.db, account = new PluginAccount(s.db));
  return account;
}
