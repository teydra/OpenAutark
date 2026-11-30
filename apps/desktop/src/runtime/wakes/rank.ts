// Einfach-Runde 2 point 25 (30.11.2026): one rank of the wake reasons – before, two tables said it the other way round
// (wakes/queue.ts STRENGTH for merging two wakes under one key, agents/dispatch-groups.ts REASON_RANK for what runs first),
// and they disagreed where nobody looked (answer over message, review over retry). Lower runs first; when two wakes merge
// under one key the lower one's reason is kept, a tie keeps the older row's.
// Owns: that order. Never: reads or writes wakes.

import type { WakeReason } from '../../shared/model/runs.ts';

/** Lower runs first – 07.11.2026: lines of people and colleagues before the agent's own follow-ups (Befund qa-2026-11-07 R2). */
export const REASON_RANK: Record<WakeReason, number> = {
  answer: 0, message: 0, manual: 0,
  child: 1,
  task: 3, event: 3, // B-054: an outside event (a new mail) runs where mail ran before as 'task'
  schedule: 4,
  retry: 5, review: 5,
  split: 6, // B-057: a split's run (its own lane) – never a queued wake, so it ranks last
  fold: 6, // a context fold's run – never a queued wake
};

/** The rank of a reason; one this build does not know (an older or newer peer's) ranks like a retry. */
export function rankOf(reason: WakeReason): number {
  return REASON_RANK[reason] ?? REASON_RANK.retry;
}

/** The reason a merged row keeps: the one that runs first; a tie keeps `older`. */
export function strongerReason(older: WakeReason, incoming: WakeReason): WakeReason {
  return rankOf(incoming) < rankOf(older) ? incoming : older;
}
