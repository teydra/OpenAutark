// How a part ended (19.12.2026: handed-over work arrives, nobody finds an "I am not finished" later). A run that ended
// 'done' says only that its turn is over; the part itself is finished, not finished with its reason, or it goes on:
//   not finished – its last words open with "Not finished" and nothing it started still runs: it failed with that line as
//                  its reason. It does not run again by itself; its origin decides (agents.split_tell, a new part, or it
//                  takes the rest over);
//   goes on      – compacting was the last thing it did: it wrote a handover to work on from, so its next turn starts
//                  from that. Last words that open with "Finished" end it all the same. GOES_ON turns at most;
//   waits        – a background command or cloud job it started still runs, or ended unread, and its last words do not
//                  open with "Finished" (waitsForCommand, 2.1.177): it goes on when that ends. 6.1.43: also after "Not
//                  finished yet: the tests still run" – 42 of the 81 parts that ever failed in one company had said so.
//   stays        – it has a place (stays.ts): its turn is over and it rests, whatever its last words are (stay-life.ts).
// A part that ended itself (agents.split_tell {to: "origin", end}) is finished with what it said there, also when its turn
// fails, crashes or is cut off after that call: it does not run again. The person's Stop still stops it.
// And which ends wake the origin while the siblings still work (comesAtOnce): a part that chose so as it ended itself, or
// that its origin marked notify and that chose nothing else (wakesOrigin), one that failed, one that somebody else
// stopped. What the origin stopped itself is no news to it. Every other end is quiet: its result lies ready for the
// origin's next step or turn, whatever that turn is about (gather.ts).
// Owns: those rules. Never: a row, a wake or a turn (runner.ts, gather.ts, reconcile.ts and agents/split-turn.ts act on them).

import type { RunJournal } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Run, RunItem } from '../../shared/model/runs.ts';
import { splitThread, type Split } from '../../shared/model/splits.ts';
import { foldPending, readFold } from '../agents/compact.ts';
import { endedItself, resultOf } from './results.ts';
import { stayOf } from './stays.ts';
import { runsBySplit } from './views.ts';

export const SELF_STOPPED = 'Stopped by its agent.';
/** Why a part that compacted is queued again. */
export const FROM_HANDOVER = 'It compacted its context; it goes on from its handover.';
/** How many turns a part may have in all when it goes on after compacting (one that stays: since it last rested). */
export const GOES_ON = 20;
/** B-080: why a part whose run ended without bringing anything back failed (it runs once more – runner.ts). */
export const NOTHING_BACK = 'It ended without last words or a note to its origin – nothing came back.';
const TOO_OFTEN = `Not finished: it ended ${GOES_ON} turns with a compaction and no result.`;
const REASON_CHARS = 300;

/** Does the end of this part wake its origin, while its siblings still work? `notify` of an ended part: what wakesOrigin said. */
export function comesAtOnce(split: Pick<Split, 'notify' | 'status' | 'error'>): boolean {
  if (split.status === 'stopped') return split.error !== SELF_STOPPED;
  return split.notify === true || split.status === 'failed';
}

/**
 * Whose word on waking holds as a part ends: its origin's, when it called the part back with "wake" (`called`); else what
 * the part chose in the run it ended itself in; else its origin's wish (`notify` on its row – an attempt that ran before
 * changes nothing there).
 */
export function wakesOrigin(runs: Pick<RunJournal, 'items'>, split: Pick<Split, 'notify'>, runId: string, called?: boolean): boolean {
  return called === true || (endedItself(runs, { id: runId })?.wake ?? split.notify === true);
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

/** The turns that count for a part's limits: all of its life, of a part that stays those since it last rested – its days there are many turns. */
export function turnsOf(deps: { runs: RunJournal; db: Db }, splitId: string): Run[] {
  const runs = runsBySplit(deps.runs, [splitId]).get(splitId) ?? [];
  const since = stayOf(deps.db, splitId)?.restedAt;
  return since === undefined ? runs : runs.filter((run) => (run.startedAt ?? 0) > since);
}

/** A part with an open background command (commands.ts) ended its turn: does it wait for that command? Not when it ended itself or says "Finished", nor beyond GOES_ON turns; "Not finished" is no end while something runs. */
export function waitsForCommand(deps: { runs: RunJournal; db: Db }, splitId: string, runId: string): boolean {
  if (endedItself(deps.runs, { id: runId }) || /^finished\b/i.test(opening(resultOf(deps.runs, { id: runId })))) return false;
  return turnsOf(deps, splitId).length < GOES_ON;
}

/** How the part of a run that ended 'done' stands; undefined: it ended as its run did. */
export function partEnd(deps: { runs: RunJournal; db: Db }, part: { agentId: string; splitId: string }, runId: string): { goesOn: true } | { unfinished: string } | undefined {
  const text = resultOf(deps.runs, { id: runId });
  let items: RunItem[] = [];
  try { items = deps.runs.items(runId); } catch { /* judged by its words */ }
  if (!endedItself(deps.runs, { id: runId }) && !/^finished\b/i.test(opening(text)) && compactedLast(deps.db, part.agentId, part.splitId, items)) {
    return turnsOf(deps, part.splitId).length < GOES_ON ? { goesOn: true } : { unfinished: TOO_OFTEN };
  }
  const line = notFinished(text);
  return line ? { unfinished: line } : undefined;
}
