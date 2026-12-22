// How a part ended (19.12.2026: handed-over work arrives, nobody finds an "I am not finished" later). A run that ended
// 'done' says only that its turn is over; the part itself is finished, not finished with its reason, or it goes on:
//   not finished – its last words open with "Not finished": it failed with that line as its reason. It does not run again
//                  by itself; its origin decides (agents.split_tell, a new part, or it takes the rest over);
//   goes on      – compacting was the last thing it did: it wrote a handover to work on from, so its next turn starts
//                  from that. Last words that open with "Finished" end it all the same. GOES_ON turns at most.
// And which ends wake the origin while the siblings still work (comesAtOnce): a part that chose so as it ended itself
// (agents.split_tell {to: "origin", end: "wake"}) or that its origin marked notify and that chose nothing else, one that
// failed, one that somebody else stopped. What the origin stopped itself is no news to it. Every other end is quiet: its
// result lies ready for the origin's next step or turn, whatever that turn is about (gather.ts).
// Owns: those rules. Never: a row, a wake or a turn (runner.ts, gather.ts, reconcile.ts and agents/split-turn.ts act on them).

import type { RunJournal } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { RunItem } from '../../shared/model/runs.ts';
import { splitThread, type Split } from '../../shared/model/splits.ts';
import { foldPending, readFold } from '../agents/compact.ts';
import { resultOf } from './results.ts';
import { runsBySplit } from './views.ts';

export const SELF_STOPPED = 'Stopped by its agent.';
/** Why a part that compacted is queued again. */
export const FROM_HANDOVER = 'It compacted its context; it goes on from its handover.';
/** How many turns a part may have in all when it goes on after compacting. */
export const GOES_ON = 20;
const TOO_OFTEN = `Not finished: it ended ${GOES_ON} turns with a compaction and no result.`;
const REASON_CHARS = 300;

/** Does this part's end wake its origin, while its siblings still work? `notify`: its origin's wish, or – once it ended itself – its own choice. */
export function comesAtOnce(split: Pick<Split, 'notify' | 'status' | 'error'>): boolean {
  return split.notify === true || split.status === 'failed' || (split.status === 'stopped' && split.error !== SELF_STOPPED);
}

/** The first line of a part's last words, without Markdown marks. */
const opening = (text: string | undefined): string => (text ?? '').split('\n').map((line) => line.replace(/\*\*|__/g, '').replace(/^[\s#>*_-]+|[\s*_]+$/g, '')).find(Boolean) ?? '';

/** The line that says a part did not finish, when its last words open with one. */
export function notFinished(text: string | undefined): string | undefined {
  const line = opening(text);
  if (!/^not (?:yet )?(?:finished|done|complete)\b/i.test(line)) return undefined;
  return line.length > REASON_CHARS ? `${line.slice(0, REASON_CHARS - 1)}…` : line;
}

/** Was compacting the last thing this run did? */
function compactedLast(db: Db, agentId: string, splitId: string, items: readonly RunItem[]): boolean {
  if (items.findLast((item) => item.kind === 'tool_call')?.name !== 'compact') return false;
  const fold = readFold(db, agentId, splitThread(splitId));
  return fold !== undefined && foldPending(fold) && fold.at >= items[0]!.createdAt; // a call without changes compacts nothing
}

/** How the part of a run that ended 'done' stands; undefined: it ended as its run did. */
export function partEnd(deps: { runs: RunJournal; db: Db }, part: { agentId: string; splitId: string }, runId: string): { goesOn: true } | { unfinished: string } | undefined {
  const text = resultOf(deps.runs, { id: runId });
  let items: RunItem[] = [];
  try { items = deps.runs.items(runId); } catch { /* judged by its words */ }
  if (!/^finished\b/i.test(opening(text)) && compactedLast(deps.db, part.agentId, part.splitId, items)) {
    return (runsBySplit(deps.runs, [part.splitId]).get(part.splitId) ?? []).length < GOES_ON ? { goesOn: true } : { unfinished: TOO_OFTEN };
  }
  const line = notFinished(text);
  return line ? { unfinished: line } : undefined;
}
