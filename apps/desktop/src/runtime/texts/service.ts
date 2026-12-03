// The text feed's one lifecycle (KI-Texte 03.12.2026): start() prunes what the app caught up with and looks at the feed once
// soon after the runtime is up, then every FEED_EVERY_MS (sooner after a failed look); stop() ends the timer and the look in
// flight. refresh() is the nudge a fold gives (context/ledger/fold.ts): it starts a look in the background when the last one is
// older than MIN_GAP_MS and never makes a turn wait for the network. One look at a time; nothing here throws into its caller.
// A look's outcome (when, when it was good, why it failed) is kept in the feed state beside the texts; status() is what
// Settings › Models shows read-only (rpc texts.status) – paths, versions and plain reasons, never a text.
// Owns: when to look, single flight, the outcome record, the status. Never: fetches or validates (feed.ts), chooses a text
// (standard.ts), reads a company's own copy, or makes a system task of anything it brings.

import type { Logger } from '../contracts.ts';
import type { TextFeedStatus } from '../../shared/model/text-feed.ts';
import { pullFeed, type ChangedText, type FeedDeps, type FeedFetch } from './feed.ts';
import type { Standards } from './standard.ts';

export const FEED_EVERY_MS = 6 * 60 * 60 * 1000;
export const FEED_RETRY_MS = 60 * 60 * 1000;
/** The first look after start: the runtime is up and the first turns are not held back by it. */
export const FEED_FIRST_MS = 20 * 1000;
/** A fold's nudge starts no look when the last one began less than this ago. */
export const MIN_GAP_MS = 15 * 60 * 1000;

export interface TextFeedDeps {
  standards: Standards;
  app: string;
  now: () => number;
  log: Pick<Logger, 'warn' | 'info'>;
  /** A look brought texts: whoever caches the old ones forgets them. */
  onChanged?: (changed: ChangedText[]) => void;
  /** Tests: the GET, the feed's address, smaller limits. */
  fetch?: FeedFetch;
  /** Tests: the keys that may sign (default: the pinned FEED_KEYS, none until the owner pins one). */
  keys?: FeedDeps['keys'];
  url?: string;
  limits?: FeedDeps['limits'];
  /** Tests: the timer (default setTimeout, unref'd so it never keeps the process alive). */
  timer?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
  everyMs?: number;
  retryMs?: number;
  firstMs?: number;
  minGapMs?: number;
}

const realTimer: NonNullable<TextFeedDeps['timer']> = {
  set: (run, ms) => { const handle = setTimeout(run, ms); handle.unref?.(); return handle; },
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 160);
}

export class TextFeed {
  private readonly deps: TextFeedDeps;
  private started = false;
  private timer: unknown;
  private running: Promise<void> | undefined;
  private abort: AbortController | undefined;
  private lastStart = -Infinity;
  private failed = false;

  constructor(deps: TextFeedDeps) {
    this.deps = deps;
  }

  /** Prunes the state and plans the first look. Idempotent. */
  start(): void {
    if (this.started) return;
    this.started = true;
    try { this.deps.standards.prune(); } catch (error) { this.deps.log.warn('feed state could not be pruned', { error: reasonOf(error) }); }
    this.plan(this.deps.firstMs ?? FEED_FIRST_MS);
  }

  /** Ends the timer and the look in flight (its request is aborted, not waited for beyond the abort). */
  async stop(): Promise<void> {
    this.started = false;
    if (this.timer !== undefined) (this.deps.timer ?? realTimer).clear(this.timer);
    this.timer = undefined;
    this.abort?.abort();
    await this.running?.catch(() => undefined);
  }

  /** A fold's nudge: a look in the background unless one runs or the last one is recent. Returns at once. */
  refresh(): void {
    if (!this.started || this.running || this.deps.now() - this.lastStart < (this.deps.minGapMs ?? MIN_GAP_MS)) return;
    void this.look();
  }

  /** One look now (a look already running is the one returned). Never rejects. */
  look(): Promise<void> {
    if (this.running) return this.running;
    const abort = new AbortController();
    this.abort = abort;
    this.lastStart = this.deps.now();
    const run = (async () => {
      let error: string | undefined;
      try {
        const { standards, app, now, log, fetch, url, limits, keys } = this.deps;
        const result = await pullFeed({ standards, app, now, log, signal: abort.signal, ...(fetch ? { fetch } : {}), ...(url ? { url } : {}), ...(limits ? { limits } : {}), ...(keys ? { keys } : {}) });
        if (result.changed.length) {
          try { this.deps.onChanged?.(result.changed); } catch (failure) { log.warn('feed change not applied', { error: reasonOf(failure) }); }
        }
      } catch (failure) {
        error = reasonOf(failure);
        this.deps.log.warn('feed look failed', { error });
      }
      this.failed = error !== undefined;
      this.record(error);
    })().finally(() => {
      this.running = undefined;
      if (this.abort === abort) this.abort = undefined;
      if (this.started) this.plan(this.failed ? (this.deps.retryMs ?? FEED_RETRY_MS) : (this.deps.everyMs ?? FEED_EVERY_MS));
    });
    this.running = run;
    return run;
  }

  /** Read-only: the last look, the texts in force from the feed, the cache. */
  status(): TextFeedStatus {
    const { standards } = this.deps;
    const state = standards.state();
    const feed = Object.keys(state.texts).sort().flatMap((path) => {
      const text = standards.get(path);
      return text?.from === 'feed' ? [{ path, v: text.v }] : [];
    });
    return {
      active: this.started,
      running: this.running !== undefined,
      ...(state.checkedAt !== undefined ? { checkedAt: state.checkedAt } : {}),
      ...(state.okAt !== undefined ? { okAt: state.okAt } : {}),
      ...(state.error ? { error: state.error } : {}),
      feed,
      shipped: Object.keys(standards.manifest().texts).length,
      cache: standards.cacheSize(),
    };
  }

  private plan(ms: number): void {
    const timer = this.deps.timer ?? realTimer;
    if (this.timer !== undefined) timer.clear(this.timer);
    this.timer = timer.set(() => { this.timer = undefined; if (this.started) void this.look(); }, ms);
  }

  /** The look's outcome beside the texts in the state; a store that fails costs only this record. */
  private record(error: string | undefined): void {
    try {
      const state = this.deps.standards.state();
      const at = this.deps.now();
      state.checkedAt = at;
      if (error === undefined) { state.okAt = at; delete state.error; } else state.error = error;
      this.deps.standards.saveState(state);
    } catch (failure) {
      this.deps.log.warn('feed outcome not stored', { error: reasonOf(failure) });
    }
  }
}
