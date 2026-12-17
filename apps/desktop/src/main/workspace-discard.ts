// The memory saver (for an 8-GB laptop, like Chrome's), three rules for workspace-browser.ts:
// - DiscardTimer: a personal tab hidden for `after` (DISCARD_AFTER_MS, 20 min) gives its page up; one timer, for the next
//   tab due – no polling, none while no tab is hidden. A kept tab is looked at again `after` later.
// - LiveTabs: at most MAX_LIVE pages stay loaded across all spaces; past that the least recently used one gives its page up;
// - LiveTabs.relieve, 08.12.2026 memory relief (host op 'memory.relieve', runtime/agents/memory-relief.ts): while agents'
//   turns wait for memory, every page out of sight that the saver may take goes now; it spares one in use (`inUse`:
//   shown on its slot, or an agent's page on the host).
// A page given up keeps its address and title and loads again when shown or used. `keep` names pages the browser keeps
// loaded (shown last, sound, muted, DevTools, a download, a watcher).
// Owns: which pages give theirs up, when and in what order. Never: imports electron or touches a page itself.

import type { Timers } from '../shared/flow/timers.ts';

export const DISCARD_AFTER_MS = 20 * 60_000;

/** The time a hidden tab keeps its page: `ms` when given, else 20 min – a test profile (WORKFORCE_TEST_DATA) may shorten it with WORKFORCE_TAB_DISCARD_MS (≥ 100), a real profile never. */
export function discardAfter(ms?: number, env: Record<string, string | undefined> = process.env): number {
  const test = Number(env.WORKFORCE_TAB_DISCARD_MS);
  return ms ?? (env.WORKFORCE_TEST_DATA && test >= 100 ? test : DISCARD_AFTER_MS);
}

/** The one timer pair (shared/flow/timers.ts), the clock and what to keep or give up. */
export interface DiscardDeps extends Timers {
  after: number;
  now(): number;
  /** The tab must stay loaded now. */
  keep(id: string): boolean;
  discard(id: string): void;
}

export class DiscardTimer {
  private readonly since = new Map<string, number>();
  private readonly deps: DiscardDeps;
  private timer: unknown = null;

  constructor(deps: DiscardDeps) { this.deps = deps; }

  /** The tab is out of sight (its time starts unless it already runs). */
  hidden(id: string): void {
    if (this.since.has(id)) return;
    this.since.set(id, this.deps.now());
    this.schedule();
  }

  /** The tab is shown (or gone): it is not due. */
  shown(id: string): void {
    if (!this.since.delete(id)) return;
    this.schedule();
  }

  /** Tabs being timed (tests, diagnostics). */
  timed(): string[] { return [...this.since.keys()]; }

  stop(): void {
    this.since.clear();
    this.schedule();
  }

  private schedule(): void {
    if (this.timer !== null) { this.deps.clear(this.timer); this.timer = null; }
    if (!this.since.size) return;
    const next = Math.min(...this.since.values()) + this.deps.after;
    this.timer = this.deps.set(() => { this.timer = null; this.run(); }, Math.max(0, next - this.deps.now()));
  }

  private run(): void {
    const now = this.deps.now();
    for (const [id, since] of [...this.since]) {
      if (now - since < this.deps.after) continue;
      if (this.deps.keep(id)) { this.since.set(id, now); continue; }
      this.since.delete(id);
      try { this.deps.discard(id); } catch { /* the tab went meanwhile */ }
    }
    this.schedule();
  }
}

/** Loaded pages across all spaces; the least recently used goes first (it loads again when shown or used). */
export const MAX_LIVE = 5;

export interface LiveTabsDeps {
  /** The tabs that have a page now. */
  loaded(): string[];
  keep(id: string): boolean;
  /** Shown on its slot, or an agent works in it unseen. */
  inUse(id: string): boolean;
  /** Gives the page up; true when it went. */
  discard(id: string): boolean;
}

export class LiveTabs {
  /** Loaded tabs, least recently used first. */
  private readonly recent = new Set<string>();
  private readonly deps: LiveTabsDeps;

  constructor(deps: LiveTabsDeps) { this.deps = deps; }

  /** `id` was just used; the pages over MAX_LIVE go, least recently used first. */
  used(id: string): void {
    this.recent.delete(id); this.recent.add(id);
    for (const old of [...this.recent]) {
      if (this.deps.loaded().length <= MAX_LIVE) return;
      if (old !== id && !this.deps.keep(old)) this.deps.discard(old);
    }
  }

  /** `id`'s page closed. */
  gone(id: string): void { this.recent.delete(id); }

  /** Memory relief: every loaded page neither in use nor kept goes now. Returns how many went. */
  relieve(): number {
    let count = 0;
    for (const id of this.deps.loaded()) if (!this.deps.inUse(id) && !this.deps.keep(id) && this.deps.discard(id)) count++;
    return count;
  }
}
