// How often the server is still used, so that one can tell when it can be switched off: per UTC day, per app version and
// kind of use. Owns: the day's numbers, their way into the database and the log lines. Never: an address, an ID, a code, a
// key or other words of a caller (of its `app` only a version number of the one form below), and never a wait or a failure
// for a caller.

/**
 * `link`: one device reaches another. `typed-number`: a search by a nine-digit number. `guest`: a meeting page reaches its
 * host. `courier`: a removal is carried to a device. `sign-in`: a connection registered – no use in itself; it shows which
 * versions are still there, also those that reach each other by the address the server told them.
 */
export type Use = 'link' | 'typed-number' | 'guest' | 'courier' | 'sign-in';

/** Where the counts outlive a restart. A store without `add` keeps none: they are then in the log lines only. */
export interface CountStore {
  /** Adds `amounts` to what is kept for `day`: all of them or none. */
  add?(day: string, amounts: Record<string, number>): Promise<void>;
}

/** What a connection says about its app. `page`: a browser or an app window (it sends an Origin, a program does not). */
export interface Caller { app?: string; directOnly?: boolean; page: boolean }
/** One of the two ends of a link. */
export interface End extends Caller { member?: unknown; bare?: boolean; findable: boolean; peers: { size: number } }

export interface Counts {
  add(use: Use, caller: Caller): void;
  /** Saves what is left. */
  close(): Promise<void>;
}

const VERSION = /^\d{1,2}\.\d{1,3}\.\d{1,4}(-beta\.\d{1,3})?$/;
/** The `app` of a hello, if it is a version number; anything else counts as unknown. */
export const appOf = (value: unknown): string | undefined => (typeof value === 'string' && VERSION.test(value) ? value : undefined);

/** A courier signs in with a certificate and names no user, is not to be found and has no linked devices (rendezvous/courier.ts
 *  of the app). An app on a phone or a PC names its user. */
const carries = (end: End) => Boolean(end.member && end.bare) && !end.findable && !end.peers.size;
export const useOf = (caller: End, other: End): Use => (caller.page ? 'guest' : carries(caller) || carries(other) ? 'courier' : 'link');

/** More versions than this on one day are `other`: a caller cannot grow what is held. */
const MAX_VERSIONS = 32;
/** Days kept while the database does not take them. */
const MAX_UNSAVED_DAYS = 15;
/** While nothing else is to be saved, the minutes the counter ran are saved this often. */
const ALIVE_MINUTES = 5;

export function createCounts(options: { store?: CountStore; log?: (message: string, data?: Record<string, number | string>) => void; now?: () => number; minuteMs?: number } = {}): Counts {
  const { store, log = () => undefined, now = Date.now, minuteMs = 60_000 } = options;
  const today = () => new Date(now()).toISOString().slice(0, 10);
  const since = new Date(now()).toISOString();
  let day = today();
  let tally: Record<string, number> = {};
  const versions = new Set<string>();
  const unsaved = new Map<string, Record<string, number>>();
  let changed = false;
  let minutes = 0;
  let writing: Promise<void> | undefined;
  let complained = -Infinity;

  const bump = (into: Record<string, number>, field: string, amount = 1) => { into[field] = (into[field] ?? 0) + amount; };
  function pending(at: string): Record<string, number> {
    let amounts = unsaved.get(at);
    if (amounts) return amounts;
    unsaved.set(at, amounts = {});
    for (const old of unsaved.keys()) {
      if (unsaved.size <= MAX_UNSAVED_DAYS) break;
      unsaved.delete(old);
    }
    return amounts;
  }
  const line = () => { changed = false; log('uses today', { day, since, ...tally }); };
  /** A new day: the line of the one that ended, also when nobody came. */
  function turn(): void {
    if (today() === day) return;
    line();
    day = today();
    tally = {};
    versions.clear();
  }

  function save(): Promise<void> {
    if (!store?.add) return Promise.resolve();
    return writing ??= (async () => {
      for (const [at, amounts] of [...unsaved]) {
        unsaved.delete(at);
        try {
          await store.add!(at, amounts);
        } catch (error) {
          const back = pending(at);
          for (const [field, amount] of Object.entries(amounts)) bump(back, field, amount);
          if (now() - complained >= 3_600_000) {
            complained = now();
            log('uses not saved', { reason: error instanceof Error ? error.message.slice(0, 120) : 'unknown' });
          }
          return;
        }
      }
    })().finally(() => { writing = undefined; });
  }

  // `starts` and `minutes` of a day show where the count has a gap: a full day has about 1440 minutes.
  if (store?.add) pending(day).starts = 1;
  log('counting uses', { since });
  const timer = setInterval(() => {
    try {
      turn();
      if (++minutes % 60 === 0 && changed) line();
      if (!store?.add) return;
      const amounts = pending(day);
      bump(amounts, 'minutes');
      if (amounts.minutes >= ALIVE_MINUTES || Object.keys(amounts).some((field) => field !== 'minutes')) void save().catch(() => undefined);
    } catch { /* counting never ends the server */ }
  }, minuteMs);
  timer.unref?.();

  return {
    add(use, caller) {
      try {
        turn();
        let version = caller.app ?? (caller.directOnly ? 'unknown' : 'before-0.3.77-beta.6');
        if (caller.app && !versions.has(caller.app)) {
          if (versions.size < MAX_VERSIONS) versions.add(caller.app);
          else version = 'other';
        }
        const field = `${version} ${use}`;
        bump(tally, field);
        if (store?.add) bump(pending(day), field);
        changed = true;
      } catch { /* counting never disturbs a caller */ }
    },
    async close() {
      clearInterval(timer);
      try {
        turn();
        if (changed) line();
        await writing;
        await save();
      } catch { /* closing goes on */ }
    },
  };
}
