// Stops of parts (SplitService.stop): which groups and parts a stop names, and what it means for each.
//   a part ends  – a running one is aborted on its lane, a waiting one stopped (one whose work is being committed ends as
//                  it ran);
//   its group    – the person's (or another agent's) stop of a group or of all its splits stops the group – its native
//                  sessions released (release.ts; again for a part whose lane ends later), its parent told once who ended it
//                  (gather.ts groupEnded; `quiet` – the person stopped the parent's own work with it – and a move tell
//                  nobody); the person's stop of one part, and the parent's own stop, let the group end normally (the
//                  parent gets the partial results);
//   one that stays (stays.ts) belongs to the place where it stays (stay-life.ts stopFor): a stop there, or a pause, cuts
//                  its turn and it rests; with its task closed or given away by a person the turn is cut as well, and its
//                  gone place ends the part (runner.ts leavePlaces, onRunEnd). A stop about another place passes it by. Its
//                  group goes on with it, and what else of the group ended here reaches the origin like any end – or nobody,
//                  where the stop is quiet.
// Owns: those rules. Never: the lane, folder or notes of a part (runner.ts does that, as StopActs).

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import type { Split, SplitGroup } from '../../shared/model/splits.ts';
import type { SplitRunEnd } from '../contracts/splits.ts';
import { BUSY_GROUPS, LIVE_SPLITS, isTerminal, type SplitCore } from './core.ts';
import { SELF_STOPPED } from './ended.ts';
import { cancelSplitWakes, groupEnded, outlivesChat, returned } from './gather.ts';
import { hush, restForMove, stopFor, stopsAt, toPause, toRest, type StopHow, type StopQuery } from './stay-life.ts';
import { resting, stayOf, stays, stopStay } from './stays.ts';

export const PERSON_STOPPED = 'Stopped by the person.';

/** What the runner does for a stop. */
export interface StopActs {
  /** This part ends for good. */
  end(split: Split, why: string): void;
  /** Aborts its turn; false when none runs. */
  cut(split: Split): boolean;
  /** Its worktree work is being committed: it ends as it ran. */
  finishing(splitId: string): boolean;
  advance(groupId: string): boolean;
}

interface Target { group: SplitGroup; splits: Split[]; whole: boolean }

/** The groups and parts a query names; an empty one: every pending or running group. */
function targetsOf(core: SplitCore, q: StopQuery): Target[] {
  const { repo } = core;
  if (q.splitId) {
    const split = repo.getSplit(q.splitId);
    const group = split && repo.getGroup(split.groupId);
    return split && group ? [{ group, splits: [split], whole: false }] : [];
  }
  const groups = q.groupId
    ? [repo.getGroup(q.groupId)].filter((group): group is SplitGroup => group !== undefined)
    : repo.listGroups({ ...(q.agentId ? { agentId: q.agentId } : {}), ...(q.conversationId ? { conversationId: q.conversationId } : {}),
      ...(q.taskId !== undefined ? { taskId: q.taskId } : {}), statuses: BUSY_GROUPS }); // taskId: exactly the groups split on that task
  const splits = repo.listSplits({ groupIds: groups.map((group) => group.id) });
  const targets: Target[] = groups.map((group) => ({ group, splits: splits.filter((split) => split.groupId === group.id), whole: true }));
  for (const stay of q.groupId ? [] : stays(core.deps.db, q.agentId)) { // a part split elsewhere that lives in this chat or task
    const split = stopsAt(stay, q) ? repo.getSplit(stay.splitId) : undefined;
    const group = split && !groups.some((one) => one.id === split.groupId) ? repo.getGroup(split.groupId) : undefined;
    if (split && group) targets.push({ group, splits: [split], whole: false });
  }
  return targets;
}

/**
 * A part that stays: its turn is cut and it rests ('cut'), it has none to cut ('left'), or its first piece of work is not to
 * come ('ends'). `later`: a pause, that work goes on after it; `closed`: a person closed the task it stays in or gave it away.
 */
function cutPart(core: SplitCore, act: StopActs, split: Split, why: string, { later, closed }: { later: boolean; closed: boolean }): 'cut' | 'left' | 'ends' {
  if (split.status === 'running') {
    if (!later || core.cuts.get(split.id)?.later !== false) core.cuts.set(split.id, { why, later }); // what a person stopped stays stopped, whatever pause follows
    if (!later) stopStay(core.deps, split.id, why); // and whatever crash (reconcile.ts)
    if (act.cut(split)) return 'cut'; // its lane reports the end (runner.ts onRunEnd)
    core.cuts.delete(split.id);
    if (later) toPause(core, split, why); else { core.commands.drop(split.id, why); toRest(core, split); }
    return 'cut';
  }
  if (closed) return stayOf(core.deps.db, split.id)?.restedAt === undefined ? 'ends' : 'left'; // one that had rested is done with its last words
  if (later) { hush(core, split, why); return 'left'; }
  const rests = resting(core.deps.db, split);
  if (!rests && split.startedAt === undefined) return 'ends';
  core.commands.drop(split.id, why);
  if (!rests) toRest(core, split); // a retry that waited for its place
  return 'left';
}

/**
 * The end of a turn, and what had cut it. The turn may have ended by itself just before the cut reached it: a pause then still
 * holds for what it left running, and after a person's Stop it neither goes on nor is tried again. What it finished stays finished.
 */
export function metBy(core: SplitCore, splitId: string, end: SplitRunEnd): { end: SplitRunEnd; paused?: string; stopped?: string } {
  const cut = core.cuts.get(splitId);
  core.cuts.delete(splitId);
  if (!cut) return { end };
  if (cut.later) return { end, paused: cut.why };
  return { end: end.status === 'done' ? end : { runId: end.runId, status: 'stopped', ...(end.read !== undefined ? { read: end.read } : {}) }, stopped: cut.why };
}

/** Stops splits (see the header). Returns how many, and the groups that changed. */
export function stopParts(core: SplitCore, act: StopActs, q: StopQuery, by: string, reason: string | undefined, how: StopHow): { count: number; changed: Set<string> } {
  const { repo } = core;
  let count = 0;
  const changed = new Set<string>();
  for (const { group, splits, whole } of targetsOf(core, q)) {
    if (group.status !== 'pending' && group.status !== 'running') continue; // ended: nothing to stop
    const self = by === group.agentId;
    const why = reason ?? (self ? SELF_STOPPED : by === HUMAN_ID ? PERSON_STOPPED : `Stopped by ${core.agentName(by)}.`);
    const live = splits.filter((split) => LIVE_SPLITS.includes(split.status) && !act.finishing(split.id));
    const over: Split[] = [];
    let stay = false; // a part of it lives on
    if (whole && how.chatGone && live.some((split) => stayOf(core.deps.db, split.id))) outlivesChat(core, group.id);
    for (const split of live) {
      const verdict = group.status === 'pending' ? 'end' : stopFor(stayOf(core.deps.db, split.id), q, how);
      const done = verdict === 'cut' ? cutPart(core, act, split, why, { later: how.later === true, closed: q.taskId !== undefined }) : verdict === 'end' ? 'ends' : 'left';
      if (done === 'ends') { restForMove(core, split, why); act.end(split, why); over.push(split); } else stay = true;
      if (done === 'left') continue;
      count++;
      changed.add(group.id);
    }
    const ended = repo.listSplits({ groupId: group.id }).every((split) => isTerminal(split.status));
    // A move (the system's stop) lets a part whose work is being committed end: its group settles then and wakes its origin.
    const committing = by === SYSTEM_ID && splits.some((split) => act.finishing(split.id));
    // Nothing ran yet, or the person stopped the whole group: it ends here, its origin told once. Otherwise it ends normally.
    if ((group.status === 'pending' && (whole || ended)) || (group.status === 'running' && whole && !stay && !self && !committing)) {
      repo.updateGroup(group.id, { status: 'stopped', endedAt: core.now() });
      const parts = repo.listSplits({ groupId: group.id });
      for (const part of parts) { core.shown.delete(part.id); core.commands.drop(part.id, why); } // a stopped group is never gathered
      core.release(parts);
      cancelSplitWakes(core, group);
      if (!self && !how.quiet && by !== SYSTEM_ID) groupEnded(core, group, why, how.chatGone);
      changed.add(group.id);
      continue;
    }
    if (stay && how.quiet) for (const split of over) repo.updateSplit(split.id, { gatheredAt: core.now() }); // whoever pressed Stop knows
    if (act.advance(group.id)) changed.add(group.id);
    else if (stay && whole && !how.quiet) for (const split of over) returned(core, split.id);
    else if (!whole && live[0]) returned(core, live[0].id);
  }
  return { count, changed };
}
