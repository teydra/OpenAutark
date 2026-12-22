// The AI texts' one interface (KI-Texte 02.12.2026): the standard of every text (texts/standard.ts) and when the feed is
// read (texts/feed.ts) – 30 s after the start, every 6 hours, and right before an agent's session begins, after a fold or
// new (owner: "immer wenn ein KI-Agent zusammenfaltet, dass dann nochmal gecheckt wird"), at most once in 10 minutes, one
// look at a time; a turn waits at most 5 s for it and goes on with what is here. After a look that brought texts or tasks the
// listeners hear it (compose/services.ts: the prompt set and the security texts read anew, the reviews of edited copies,
// the tasks from Autark). A running session gets a changed Autark text as changed lines in its next turn
// (agents/stable-delta.ts); a fold or a new session reads it whole.
// 22.12.2026: until the first signed publish GitHub has no feed at all. That is the normal state and no failure: it is said
// once per start as info. Every other failure warns, also a feed that is gone after one was read.
// Owns: the timing, the state's times and error, the listeners. Never: throws from a look, or blocks a turn longer than SESSION_WAIT_MS.
// Off while the app trusts no key (texts/feed-keys.ts, Felix #404): no timer is set and refresh() makes no look – at the
// start, on the timer, before a session or by hand (texts.check) –, and status() says the feed is off and names nothing from it.

import type { Logger } from '../contracts.ts';
import { NoFeedYet, pullFeed, type FeedFetch, type PullResult } from './feed.ts';
import { FEED_OFF, Standards, type StandardsDeps, type StandardText } from './standard.ts';

export const FEED_EVERY_MS = 6 * 60 * 60_000;
export const FEED_MIN_GAP_MS = 10 * 60_000;
export const FEED_FIRST_MS = 30_000;
export const SESSION_WAIT_MS = 5_000;

export type FeedReason = 'start' | 'timer' | 'session' | 'manual';

export interface TextsDeps extends StandardsDeps {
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
  private saidNoneYet = false;
  private timers: Array<ReturnType<typeof setTimeout>> = [];

  constructor(deps: TextsDeps) {
    this.deps = deps;
    this.standards = new Standards(deps);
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
    if (!this.standards.on) return { off: FEED_OFF, texts: [], tasks: [] };
    const state = this.standards.state();
    const held = this.standards.held();
    return {
      ...(state.checkedAt !== undefined ? { checkedAt: state.checkedAt } : {}),
      ...(state.okAt !== undefined ? { okAt: state.okAt } : {}),
      ...(state.error ? { error: state.error } : {}),
      texts: Object.entries(held.texts).filter(([rel]) => this.standards.get(rel)?.from === 'feed').map(([rel, entry]) => ({ rel, v: entry.v })),
      tasks: Object.entries(held.tasks).map(([rel, entry]) => ({ rel, date: entry.date })),
    };
  }

  /**
   * One look at the feed, unless one ran less than 10 minutes ago (`force`: the person's own "check now") or runs now – then
   * that one is awaited. Never throws: a failure is kept in the state and logged.
   */
  refresh(why: FeedReason, options: { force?: boolean } = {}): Promise<void> {
    if (!this.standards.on) return Promise.resolve(); // no key to check it by: no look at all
    if (this.running) return this.running;
    const state = this.standards.state();
    if (!options.force && state.checkedAt !== undefined && this.deps.now() - state.checkedAt < FEED_MIN_GAP_MS) return Promise.resolve();
    this.running = this.look(why).finally(() => { this.running = undefined; });
    return this.running;
  }

  /** Before a session begins, after a fold or new: a look, awaited at most SESSION_WAIT_MS (it goes on in the background). */
  async beforeSession(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = new Promise<void>((resolve) => { timer = setTimeout(resolve, SESSION_WAIT_MS); timer.unref?.(); });
    try { await Promise.race([this.refresh('session'), wait]); } finally { if (timer) clearTimeout(timer); }
  }

  /** The start, when every tool is registered (Standards.fits asks for them): old feed copies go, the first look follows after FEED_FIRST_MS, then every FEED_EVERY_MS. */
  start(): void {
    if (!this.standards.on) { this.deps.log.info('text feed off: this app trusts no key yet', {}); return; } // nothing touched, no timers
    try { this.standards.settle(); } catch (error) { this.deps.log.warn('feed texts not settled', { error: String(error) }); }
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
      result = await pullFeed({ standards: this.standards, log: this.deps.log, ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}), ...(this.deps.url ? { url: this.deps.url } : {}) });
      const state = this.standards.state();
      delete state.error;
      this.standards.saveState({ ...state, checkedAt: at, okAt: at });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const state = this.standards.state();
      if (!(error instanceof NoFeedYet) || state.okAt !== undefined) this.deps.log.warn('text feed not read', { why, error: message });
      else if (!this.saidNoneYet) {
        this.saidNoneYet = true;
        this.deps.log.info('no texts published on GitHub yet: the app uses its own', { why });
      }
      try { this.standards.saveState({ ...state, checkedAt: at, error: message }); } catch { /* the next look tries again */ }
      return;
    }
    if (!result.changed.length && !result.tasks.length) return;
    for (const listener of this.listeners) {
      try { listener(result); } catch (error) { this.deps.log.warn('text feed listener failed', { error: String(error) }); }
    }
  }
}
