// R22 (live 17.11.2026: with the PC out of memory, every browser call in the person's pane answered "The page did not
// answer in time" for over an hour, also after a reload; only render-process-gone had a message, a hung renderer had
// none): one side tab's hung renderer, and its one restart. Hung is what Electron's hang monitor says ('unresponsive'
// until 'responsive') when a command of ours timed out meanwhile, or MISSES timed-out commands in a row without one
// answer between them. The restart ends the renderer and loads the page again in a new one
// (forcefullyCrashRenderer, then reload – Electron's documented way out of 'unresponsive'): the tab's session partition
// is persistent, so its cookies and sign-ins stay; what the page held only in memory (a half-filled form) is gone.
// Owns: the hung state of one tab and its restart. Never: restarts a tab that only answered slowly once, one whose
// DevTools hold it (paused there), or one tab more than once per RESTART_GAP_MS.

import type { ContentsLike } from './cdp.ts';

export const HUNG_RESTARTED = 'This page hung – it stopped answering, often when memory is short. I restarted it; its sign-ins are kept. Try again once it has loaded.';
/** Timed-out commands in a row (10 s each) that count as hung without Electron's word. */
export const MISSES = 3;
export const RESTART_GAP_MS = 2 * 60_000;
/** The reload waits this long at most for the old renderer to be gone. */
const GONE_WAIT_MS = 3_000;

export class HangWatch {
  private readonly contents: ContentsLike;
  private readonly now: () => number;
  private unresponsive = false;
  private misses = 0;
  private restartedAt = -Infinity;
  private readonly onHung = () => { this.unresponsive = true; };
  private readonly onBack = () => { this.unresponsive = false; this.misses = 0; };

  constructor(contents: ContentsLike, now: () => number = Date.now) {
    this.contents = contents;
    this.now = now;
    contents.on?.('unresponsive', this.onHung);
    contents.on?.('responsive', this.onBack);
  }

  /** A command was answered: the page lives. */
  answered(): void { this.misses = 0; }

  /** A command timed out: true when the tab counts as hung and was restarted now. */
  timedOut(): boolean {
    this.misses++;
    if (!this.unresponsive && this.misses < MISSES) return false;
    const contents = this.contents;
    if (contents.isDestroyed() || contents.isDevToolsOpened?.() || !contents.forcefullyCrashRenderer || !contents.reload || !contents.on) return false;
    if (this.now() - this.restartedAt < RESTART_GAP_MS) return false;
    this.restartedAt = this.now();
    this.misses = 0;
    this.unresponsive = false;
    restart(contents);
    return true;
  }

  dispose(): void {
    this.contents.removeListener?.('unresponsive', this.onHung);
    this.contents.removeListener?.('responsive', this.onBack);
  }
}

/**
 * Ends the tab's renderer and reloads the page once the old one is gone – so the workspace browser's
 * 'render-process-gone' (which hides the page behind its error) comes before 'did-start-loading' (which shows it again).
 */
function restart(contents: ContentsLike): void {
  let done = false;
  const reload = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    contents.removeListener?.('render-process-gone', reload);
    if (!contents.isDestroyed()) contents.reload!();
  };
  contents.on!('render-process-gone', reload);
  const timer = setTimeout(reload, GONE_WAIT_MS);
  timer.unref?.();
  try { contents.forcefullyCrashRenderer!(); } catch { reload(); }
}
