// How often a plugin may wake the agents in all: one account per plugin, over every chat it writes in and every task it makes,
// changes or ends. Each agent that wakes starts a turn, which costs the person money or quota, so a plugin whose code never
// stops has to come to rest by itself, wherever it writes. The limits of one chat (plugin-guard.ts) stay beside it.
//  - 60 wakes an hour and 200 a day, rolling. It lifts by itself at half the count, like the limit of a chat.
//  - What is counted is the wake itself (WakeQueue.onChange), one for each agent: what wakes nobody costs nothing, however much
//    of it a plugin writes, and a new way to wake somebody is counted without being named here.
//  - A person's line in a chat takes the wakes of that chat out: a plugin a person talks through never runs dry.
// It counts by the plugin's id, so neither a new title nor a new start of its code is a way around. In memory only: a plugin
// cannot start Autark again. What a full account means is said where the plugin writes: a line stands and wakes nobody
// (delivery-route.ts), a task call that would wake an agent is refused (rpc/plugin-wakes.ts).
// Owns: this count. Never: wakes, refuses, or writes lines.

import type { WakeQueue } from '../contracts/wakes.ts';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

export const PLUGIN_ACCOUNT = { perHour: 60, perDay: 200 } as const;

/** The limit an account rests at. */
export type FullAccount = 'hour' | 'day';

/** One agent that woke, and in which chat; without one no line of a person takes it out. */
export interface Woke { at: number; chat?: string }
/** `told`: the chats that say already that the account rests. */
interface Book { wakes: Woke[]; full?: FullAccount; told: Set<string> }

export class PluginAccount {
  private readonly books = new Map<string, Book>();

  /** The limit this plugin rests at now; undefined while there is room. */
  full(plugin: string, now: number): FullAccount | undefined {
    const book = this.books.get(plugin);
    if (!book) return undefined;
    book.wakes = book.wakes.filter(({ at }) => now - at < DAY);
    const inDay = book.wakes.length;
    const inHour = book.wakes.filter(({ at }) => now - at < HOUR).length;
    if (book.full === 'day' && inDay > PLUGIN_ACCOUNT.perDay / 2) return 'day';
    if (book.full === 'hour' && inHour > PLUGIN_ACCOUNT.perHour / 2) return 'hour';
    book.full = inDay >= PLUGIN_ACCOUNT.perDay ? 'day' : inHour >= PLUGIN_ACCOUNT.perHour ? 'hour' : undefined;
    if (!book.full) book.told.clear();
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
    let book = this.books.get(plugin);
    if (!book) this.books.set(plugin, book = { wakes: [], told: new Set() });
    const woke: Woke = { at: now, chat };
    book.wakes.push(woke);
    return woke;
  }

  /** A wake that was counted for a write that then failed. */
  drop(plugin: string, woke: Woke): void {
    const book = this.books.get(plugin);
    if (book) book.wakes = book.wakes.filter((other) => other !== woke);
  }

  /** Whether this chat has yet to say that the account rests; true once in each rest. */
  tell(plugin: string, chat: string): boolean {
    const told = this.books.get(plugin)?.told;
    if (!told || told.has(chat)) return false;
    told.add(chat);
    return true;
  }

  /** A person wrote in this chat: its wakes leave every account. */
  release(chat: string): void {
    for (const book of this.books.values()) {
      const others = book.wakes.filter((woke) => woke.chat !== chat);
      if (others.length === book.wakes.length) continue;
      book.wakes = others;
      book.full = undefined; // counted anew: the rest ends unless the others fill it alone
    }
  }
}

const accounts = new WeakMap<object, PluginAccount>();

/** The one account book of this company, for the lines and the tasks alike. */
export function pluginAccount(s: { db: object }): PluginAccount {
  let account = accounts.get(s.db);
  if (!account) accounts.set(s.db, account = new PluginAccount());
  return account;
}
