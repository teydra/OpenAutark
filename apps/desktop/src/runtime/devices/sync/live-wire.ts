// What this PC tells one other PC of its running work (24.12.2026: the whole list went out up to twice a second, about
// 680 MB a day, also to a PC nobody looked at). A run's steps travel only while somebody looks at the PC that hears of
// them; otherwise it hears that a run started, ended or works for another chat, and a small sign of life each round.
// - 'sync.live.follow' {look} asks. The answer is the whole list and its number; from then on feed.changed {live} brings
//   what changed since, each with the next number. A sign of life repeats the last one, so a lost change shows there.
// - A PC that never asked is an older one, or did not get to it yet. It replaces its list with whatever arrives, and takes
//   a notice without `runs` as "pull now": it gets {runs}, always whole – at once when a run starts, ends or moves, and
//   the steps with the next round.
// Owns: what one PC holds and what it hears next. Never: decides which runs it may hear of (live.ts shown), or sends.

import type { AgentActivity } from '../../../shared/model/runs.ts';
import { runChanges, runTexts, type RunChanges, type RunTexts } from '../../../shared/model/run-changes.ts';

export const FOLLOW_METHOD = 'sync.live.follow';

/** `look`: this PC takes the other one for looked at – that one asks again when it is not so. */
export interface LiveChange extends RunChanges { n: number; look: boolean }
export type LiveNotice = { runs: AgentActivity[] } | { live: LiveChange };
export interface LiveAnswer { n: number; look: boolean; runs: AgentActivity[] }

/** A run without what it does right now: who works, since when and for which chats is needed also where nobody looks. */
function quiet(run: AgentActivity): AgentActivity {
  const out = { ...run, note: '' };
  delete out.step;
  delete out.stepSince;
  delete out.plain;
  delete out.thinking;
  delete out.waiting;
  return out;
}

export class LiveOut {
  /** Undefined: that PC never asked. */
  private look?: boolean;
  private n = 0;
  /** What it holds; the runs without their steps, unless somebody looks there. */
  private told: RunTexts = new Map();
  private toldAt = 0;

  /** That PC asked: the whole list, `runs` being what it may hear of. */
  follow(look: boolean, runs: AgentActivity[], now: number): LiveAnswer {
    this.look = look;
    const seen = look ? runs : runs.map(quiet);
    this.told = runTexts(seen);
    this.toldAt = now;
    return { n: ++this.n, look, runs: seen };
  }

  /** What it hears now; undefined while nothing changed for it and no round is due. */
  next(runs: AgentActivity[], now: number, roundMs: number): LiveNotice | undefined {
    const seen = this.look ? runs : runs.map(quiet);
    const texts = runTexts(seen);
    const changes = runChanges(this.told, texts, seen);
    if (!changes && now < (this.due(roundMs) ?? Infinity)) return undefined;
    this.told = texts;
    this.toldAt = now;
    if (this.look === undefined) return { runs };
    if (changes) this.n++;
    return { live: { n: this.n, look: this.look, ...changes } };
  }

  /** When it must hear from this PC again; never while it holds no run: a PC that may not know of a run hears nothing at all. */
  due(roundMs: number): number | undefined {
    return this.told.size ? this.toldAt + roundMs : undefined;
  }
}
