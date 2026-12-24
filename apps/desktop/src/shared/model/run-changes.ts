// What changed in the list of running runs since the last look (24.12.2026: the whole list four times a second was most of
// what a phone received, and 3 % of it was new). The sender compares with the texts it sent last (runChanges), the
// receiver lays the changes over the list it has (withRunChanges) and holds the sender's list again, in its order.
// Owns: both halves of that, side by side. Never: sends, counts or stores anything (runtime/rpc/follow-runs.ts and
// ui/lib/follow-work.ts do).
import type { AgentActivity } from './runs.ts';

/** `runs`: new or changed, each whole; `ended`: ids that left the list; `order`: every id, only when the list is ordered otherwise than kept runs first, new ones behind them. */
export interface RunChanges { runs?: AgentActivity[]; ended?: string[]; order?: string[] }

/** Each run's text by its id, in the list's order: what the next look compares with. */
export type RunTexts = ReadonlyMap<string, string>;

export function runTexts(active: readonly AgentActivity[]): RunTexts {
  return new Map(active.map((run) => [run.runId, JSON.stringify(run)]));
}

/** What makes the list behind `before` the list behind `now`, whose runs are `active`; undefined when they are the same. */
export function runChanges(before: RunTexts, now: RunTexts, active: readonly AgentActivity[]): RunChanges | undefined {
  const runs = active.filter((run) => before.get(run.runId) !== now.get(run.runId));
  const ended = [...before.keys()].filter((id) => !now.has(id));
  const order = [...now.keys()];
  const laid = [...[...before.keys()].filter((id) => now.has(id)), ...order.filter((id) => !before.has(id))]; // as withRunChanges leaves it
  const moved = laid.some((id, at) => id !== order[at]);
  if (!runs.length && !ended.length && !moved) return undefined;
  return { ...(runs.length ? { runs } : {}), ...(ended.length ? { ended } : {}), ...(moved ? { order } : {}) };
}

/** `active` with the changes: ended runs gone, changed ones in their place, new ones at the end, or all in `order`. */
export function withRunChanges(active: readonly AgentActivity[], changes: RunChanges): AgentActivity[] {
  const all = new Map(active.map((run) => [run.runId, run]));
  for (const id of changes.ended ?? []) all.delete(id);
  for (const run of changes.runs ?? []) all.set(run.runId, run);
  return changes.order ? changes.order.flatMap((id) => all.get(id) ?? []) : [...all.values()];
}
