// One client that follows the running work (agents.follow, 24.12.2026: a device gets only what it needs right now): the
// whole list once, then only what changed in what THIS client may see (activity.changed), numbered without a gap – a
// client that misses a number asks for the whole list again. A page nobody sees says {on: false} and gets nothing.
// Following is a lease the page renews ({keep}): a page that went away without a word – a phone froze it, its last line
// was lost – costs at most FOLLOW_MS. When a lease ends unrenewed, the next change skips a number and says no more: a page
// that is still there (the PC slept, its timers were held back) sees the gap and asks again. A renewal's answer names the
// last number, so a lost last change shows too. The number only rises, also while a phone's page reloads: its app keeps
// the one connection (P8).
// Owns: what was sent last, the number and the lease. Never: decides what the client may see, or sends (running-work.ts).
import type { EventMap, OpenWork } from '../../shared/api/events.ts';
import type { ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import { runChanges, runTexts, type RunTexts } from '../../shared/model/run-changes.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';

/** How long a client is followed without a word from it: a page renews every 20 s, one in the background with a call at least every minute. */
export const FOLLOW_MS = 90_000;

/** What the client may see now: the running runs, and who stopped with work open (never for an employee's device). */
export interface SeenWork { active: AgentActivity[]; open?: OpenWork[] }

export class RunFollow {
  private n = 0;
  /** The lease's end; undefined while the client does not follow. */
  private until: number | undefined;
  private runs: RunTexts = new Map();
  private open = '';
  private readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  /** Does the client hear changes now? */
  get on(): boolean {
    return this.until !== undefined && this.now() < this.until;
  }

  /** agents.follow: the whole list – only the number for {on: false}, and for a renewal that came in time. */
  answer(ask: ParamsOf<'agents.follow'>, look: () => SeenWork): ResultOf<'agents.follow'> {
    const renewed = ask.keep === true && this.on;
    this.until = ask.on ? this.now() + FOLLOW_MS : undefined;
    if (!ask.on || renewed) return { n: this.n };
    const seen = look();
    this.runs = runTexts(seen.active);
    this.open = JSON.stringify(seen.open ?? []);
    return { n: this.n, ...seen };
  }

  /** What changed since the last list or change; undefined when nothing did, or when the client does not follow. */
  change(look: () => SeenWork): EventMap['activity.changed'] | undefined {
    if (this.until === undefined) return undefined;
    if (!this.on) { // the lease ended unrenewed: one skipped number, then silence
      this.until = undefined;
      this.n += 2;
      return { n: this.n };
    }
    const { active, open = [] } = look();
    const runs = runTexts(active);
    const openText = JSON.stringify(open);
    const changes = runChanges(this.runs, runs, active);
    const opened = openText !== this.open;
    if (!changes && !opened) return undefined;
    this.runs = runs;
    this.open = openText;
    return { n: ++this.n, ...changes, ...(opened ? { open } : {}) };
  }
}
