// How a new device finds the devices of a number (My ID, joining): once at the start, and for a typed number again and again while its
// digits stand, because a person often opens her other device only when she sees them.
// - The digits stand only while the last search that got its whole answer began less than FRESH_MS ago. An older device waits as long
//   after it came to the server before it tries digits (reach.ts): whoever may enter them was there for a whole search.
// - After sleep an answer may arrive before a timer that was due long ago. The same cutoff applies to both the search and its request.
// - A search has its answer once the server said who is there and every device asked in it has answered.
// - The server counts a search that finds nobody, and lets an address rest after too many. So a run makes only a few of those; then
//   it searches no more and its digits end by themselves.
// Owns: when it searches, and the end of digits nobody vouches for any more. Never: whom it asks and what a refusal means (request.ts).

import type { Timers } from '../../flow/timers.ts';
import type { Clock } from '../../contracts.ts';
import type { Found, Request, Stop } from './request.ts';
import type { ServerLine } from './server-line.ts';
import { FRESH_MS } from './words.ts';

export const CONNECT_MS = 10_000;
/** From the beginning of one search to the next. The server takes ten a minute. */
export const SEARCH_MS = 10_000;
/** How many searches of one run may find nobody, unless it is told otherwise. */
const MISSES = 4;

interface Deps {
  /** Typed: it goes on searching. A scanned code names its device, which was asked at the start. */
  typed: boolean;
  number: string;
  misses?: number;
  line: ServerLine;
  request: Request;
  near?(found: (found: Found) => void): Promise<void>;
  clock: Clock;
  timers: Timers;
  /** This way ends with this. */
  stop(why: Stop): void;
}
type Timer = ReturnType<Timers['set']>;

export class Search {
  readonly #deps: Deps;
  readonly #timers = new Set<Timer>();
  #over = false;
  #misses = 0;
  /** When the next search may begin. */
  #next: Promise<void> = Promise.resolve();
  /** Ends the digits when no later search gets its answer in time. */
  #stale: Timer | undefined;
  /** Why the last search got none. */
  #why: Stop = { stop: 'nobody' };

  constructor(deps: Deps) { this.#deps = deps; }

  get #most(): number { return this.#deps.misses ?? MISSES; }

  stop(): void {
    this.#over = true;
    for (const timer of this.#timers) this.#deps.timers.clear(timer);
    this.#timers.clear();
  }

  async run(): Promise<void> {
    const { typed, request, near, stop } = this.#deps;
    const early: Found[] = [];
    let open = !typed;
    const others = near?.((found) => { if (open) void request.add(found); else early.push(found); }).catch(() => {});
    const { answered, failed } = await this.#server(false);
    if (this.#over) return;
    if (failed && typed) { stop(failed.why); return; }
    open = true;
    for (const found of early) void request.add(found);
    const again = typed ? this.#again(answered) : undefined; // it does not wait for the own network, which may take its time
    await others;
    request.complete();
    await again;
  }

  async #again(first: Promise<void> | undefined): Promise<void> {
    await first; // a later list must not renew an earlier search whose asks are still waiting
    let listening = false;
    while (!this.#over && !this.#deps.request.proved && this.#misses < this.#most) {
      await this.#next;
      if (!this.#current()) return;
      // A retry after a short wait need not wait for the own network, or start a second listener.
      if (this.#deps.near && !listening) {
        listening = true;
        void this.#deps.near((found) => { void this.#deps.request.add(found, true); }).catch(() => {}).finally(() => { listening = false; });
      }
      const { answered, failed } = await this.#server(true);
      await answered;
      if (this.#over) return;
      if (failed?.wait) this.#next = this.#pause(failed.wait);
    }
  }

  /** One search at the server. `answered`: every device asked in it has answered. */
  async #server(later: boolean): Promise<{ answered?: Promise<void>; failed?: { why: Stop; wait?: number } }> {
    const { typed, line, request, number, clock } = this.#deps;
    try {
      const ready = await line.ready(CONNECT_MS);
      const begun = clock.now();
      if (!this.#current(begun)) return {};
      if (!ready) return this.#failed({ stop: 'offline' });
      if (typed) {
        this.#next = this.#pause(SEARCH_MS);
        if (!later) this.#limit(begun); // the first search has to answer in time too
      }
      const found = await line.find(number);
      if (!this.#current()) return {};
      if (!found) this.#misses++;
      const answered = (found ? request.add(found, later) : Promise.resolve()).then(() => {
        const now = clock.now();
        if (!this.#current(now)) return;
        // A local failure is not an answer. Until a whole round replies the previous deadline stands.
        if (typed && !request.answered) { this.#why = { stop: 'busy' }; return; }
        if (typed && later) this.#limit(begun, now);
        this.#why = { stop: this.#misses >= this.#most ? 'nobody' : 'busy' };
      });
      return { answered };
    } catch (error) {
      if (!this.#current()) return {};
      const { code, wait } = ((error as { details?: unknown } | null)?.details ?? {}) as { code?: unknown; wait?: unknown };
      if (code !== 'blocked' && code !== 'rate_limited') return this.#failed({ stop: 'offline' });
      const ms = (typeof wait === 'number' && wait > 0 ? wait : 60) * 1_000;
      return this.#failed({ stop: 'busy', again: clock.now() + ms }, ms);
    }
  }

  #failed(why: Stop, wait?: number): { failed: { why: Stop; wait?: number } } {
    this.#why = why;
    if (!wait && !this.#over) this.#next = this.#pause(SEARCH_MS);
    return { failed: { why, ...(wait === undefined ? {} : { wait }) } };
  }

  #current(now = this.#deps.clock.now()): boolean {
    const { typed, request } = this.#deps;
    return !this.#over && (!typed || (!request.proved && request.inTime(now)));
  }

  #limit(begun: number, now = begun): void {
    const until = Math.min(begun, now) + FRESH_MS; // the clock may have been set back since it began
    if (this.#stale !== undefined) this.#clear(this.#stale);
    const expire = () => {
      if (this.#over || this.#deps.request.proved) return;
      this.stop(); // closing the run may call back into us
      this.#deps.stop(this.#why);
    };
    this.#deps.request.limitSearch(until, expire);
    this.#stale = this.#set(expire, until - now);
  }

  #set(run: () => void, ms: number): Timer {
    const timer: Timer = this.#deps.timers.set(() => { this.#timers.delete(timer); run(); }, ms);
    this.#timers.add(timer);
    return timer;
  }
  #clear(timer: Timer): void { this.#timers.delete(timer); this.#deps.timers.clear(timer); }
  #pause(ms: number): Promise<void> { return new Promise((resolve) => { this.#set(resolve, ms); }); }
}
