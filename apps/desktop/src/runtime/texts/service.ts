// The AI texts' one interface (KI-Texte 02.12.2026): the standard of every text (texts/standard.ts) and when the feed is
// read (texts/feed.ts) – 30 s after the start, every 6 hours, and right before an agent's fold rebuilds its session (owner:
// "immer wenn ein KI-Agent zusammenfaltet, dass dann nochmal gecheckt wird"), at most once in 10 minutes, one look at a
// time; a fold waits at most 5 s for it and goes on with what is here. After a look that brought texts or tasks the
// listeners hear it (compose/services.ts: the prompt set and the security texts read anew, the reviews of edited copies,
// the tasks from Autark). A running session gets a changed standard as changed lines in its next turn (agents/volatile-delta.ts
// stableDelta); a fold or a new session reads it whole.
// Owns: the timing, the state's times and error, the listeners. Never: throws from a look, or blocks a turn longer than FOLD_WAIT_MS.
// Off until signed (texts/standard.ts FEED_TEXTS_APPLY, Felix #404): no timer is set and refresh() makes no look – at the
// start, on the timer, before a fold or by hand (texts.check) –, and status() says the feed is off and names nothing from it.

import type { Logger } from '../contracts.ts';
import type { KvRepo } from '../store/kv.ts';
import { pullFeed, type FeedFetch, type PullResult } from './feed.ts';
import { FEED_OFF, FEED_TEXTS_APPLY, Standards, type StandardText } from './standard.ts';

export const FEED_EVERY_MS = 6 * 60 * 60_000;
export const FEED_MIN_GAP_MS = 10 * 60_000;
export const FEED_FIRST_MS = 30_000;
export const FOLD_WAIT_MS = 5_000;

export type FeedReason = 'start' | 'timer' | 'fold' | 'manual';

export interface TextsDeps {
  resources: string;
  data: string;
  app: string;
  kv: Pick<KvRepo, 'get' | 'set'>;
  now: () => number;
  log: Pick<Logger, 'warn' | 'info'>;
  fetch?: FeedFetch;
  url?: string;
}

/** What Settings › AI shows of the feed. */
export interface FeedStatus {
  checkedAt?: number;
  okAt?: number;
  error?: string;
  /** The feed is off in this version (FEED_OFF says why) – no look happens, so no error and no "Check now". */
  off?: string;
  /** Texts the feed brought that are in use now (newer than the app's own). */
  texts: Array<{ rel: string; v: number }>;
  tasks: Array<{ rel: string; date: string }>;
}

export class Texts {
  readonly standards: Standards;
  private readonly deps: TextsDeps;
  private readonly listeners = new Set<(result: PullResult) => void>();
  private running?: Promise<void>;
  private timers: Array<ReturnType<typeof setTimeout>> = [];

  constructor(deps: TextsDeps) {
    this.deps = deps;
    this.standards = new Standards({ resources: deps.resources, data: deps.data, app: deps.app, kv: deps.kv, now: deps.now, log: deps.log });
  }

  /** A text's standard: the app's own or the newer one the feed brought (undefined: neither has it). */
  standard(rel: string): StandardText | undefined {
    return this.standards.get(rel);
  }

  /** Hears every look that brought texts or tasks. */
  onChange(listener: (result: PullResult) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  status(): FeedStatus {
    if (!FEED_TEXTS_APPLY) return { off: FEED_OFF, texts: [], tasks: [] };
    const state = this.standards.state();
    return {
      ...(state.checkedAt !== undefined ? { checkedAt: state.checkedAt } : {}),
      ...(state.okAt !== undefined ? { okAt: state.okAt } : {}),
      ...(state.error ? { error: state.error } : {}),
      texts: Object.entries(state.texts).filter(([rel]) => this.standards.get(rel)?.from === 'feed').map(([rel, entry]) => ({ rel, v: entry.v })),
      tasks: Object.entries(state.tasks).map(([rel, entry]) => ({ rel, date: entry.date })),
    };
  }

  /**
   * One look at the feed, unless one ran less than 10 minutes ago (`force`: the person's own "check now") or runs now – then
   * that one is awaited. Never throws: a failure is kept in the state and logged.
   */
  refresh(why: FeedReason, options: { force?: boolean } = {}): Promise<void> {
    if (!FEED_TEXTS_APPLY) return Promise.resolve(); // off until signed: no look at all
    if (this.running) return this.running;
    const state = this.standards.state();
    if (!options.force && state.checkedAt !== undefined && this.deps.now() - state.checkedAt < FEED_MIN_GAP_MS) return Promise.resolve();
    this.running = this.look(why).finally(() => { this.running = undefined; });
    return this.running;
  }

  /** Before a fold rebuilds a session: a look, awaited at most FOLD_WAIT_MS (the look goes on in the background). */
  async beforeFold(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = new Promise<void>((resolve) => { timer = setTimeout(resolve, FOLD_WAIT_MS); timer.unref?.(); });
    try { await Promise.race([this.refresh('fold'), wait]); } finally { if (timer) clearTimeout(timer); }
  }

  /** The start: old feed copies go, the first look follows after FEED_FIRST_MS, then every FEED_EVERY_MS. */
  start(): void {
    if (!FEED_TEXTS_APPLY) { this.deps.log.info('text feed off until signed', {}); return; } // no prune, no timers
    try { this.standards.prune(); } catch (error) { this.deps.log.warn('feed texts not pruned', { error: String(error) }); }
    const first = setTimeout(() => void this.refresh('start'), FEED_FIRST_MS);
    const every = setInterval(() => void this.refresh('timer'), FEED_EVERY_MS);
    first.unref?.();
    every.unref?.();
    this.timers = [first, every];
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }

  private async look(why: FeedReason): Promise<void> {
    const at = this.deps.now();
    let result: PullResult | undefined;
    try {
      result = await pullFeed({ standards: this.standards, app: this.deps.app, now: this.deps.now, log: this.deps.log, ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}), ...(this.deps.url ? { url: this.deps.url } : {}) });
      const state = this.standards.state();
      delete state.error;
      this.standards.saveState({ ...state, checkedAt: at, okAt: at });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.deps.log.warn('text feed not read', { why, error: message });
      try { this.standards.saveState({ ...this.standards.state(), checkedAt: at, error: message }); } catch { /* the next look tries again */ }
      return;
    }
    if (!result.changed.length && !result.tasks.length) return;
    for (const listener of this.listeners) {
      try { listener(result); } catch (error) { this.deps.log.warn('text feed listener failed', { error: String(error) }); }
    }
  }
}
