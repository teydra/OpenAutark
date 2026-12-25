// 02.12.2026 (task_52zcqqxn): work taken out of its owner's hands. In Demo Workshop a colleague dropped a to-do 330 ms
// after its owner's turn started; the turn never heard of it and went on for 11 minutes with steps that cannot be undone.
// This module reads from the task's change log (tasks/changes.ts) whether someone other than an agent ended its task
// (done or dropped) or gave it to someone else. It also writes the one line that tells that agent's running turn: the
// notice that goes into the turn (tasks/owners.ts stopRuns), and the refusal of an outside step at the tool boundary
// (tools/task-taken.ts).
// Owns: that reading (who ended a task, too) and that line.
// Never: changes a task, stops a turn, or counts an end or a move the agent made itself.

import { said, saidTitle } from '../../shared/text/plugin-label.ts';
import { isFinished, type Task } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { nameOf } from './names.ts';

/** Who took the task from its agent, and how: ended it (done or dropped), gave it to `to`, or removed it (tasks/owners.ts only). */
export interface Taken {
  by: string;
  how: 'done' | 'dropped' | 'given' | 'removed';
  to?: string;
  why?: string;
  at: number;
}

/** Whose words a task's result is: who ended it, or its maker once the change log no longer holds that (it keeps about a day; among plugins only the maker can end it). */
export const endedBy = (task: Pick<Task, 'createdBy' | 'ledger'>): string => task.ledger?.changes?.findLast((change) => change.kind === 'finish')?.by ?? task.createdBy;

/** The latest change that ended `task` and the reason it gave (the name in "Dropped by …:" is the change's own). */
function ending(task: Pick<Task, 'ledger' | 'result'>) {
  return {
    end: task.ledger.changes?.findLast((change) => change.kind === 'finish'),
    why: task.result?.summary?.replace(/^Dropped by [^:]*:\s*/, '').trim(),
  };
}

/**
 * What took `task` from `agentId` when someone else did it. The agent still owns the task and it is not finished, or the
 * agent ended or gave it away itself, or it was never the agent's task: undefined. The task's latest change of that kind
 * decides.
 */
export function takenFrom(task: Pick<Task, 'status' | 'assigneeKind' | 'assigneeId' | 'ledger' | 'result'>, agentId: string): Taken | undefined {
  const mine = task.assigneeKind === 'agent' && task.assigneeId === agentId;
  if (mine) {
    if (!isFinished(task.status)) return undefined;
    const { end, why } = ending(task);
    if (!end || end.by === agentId) return undefined;
    return { by: end.by, how: task.status === 'done' ? 'done' : 'dropped', at: end.at, ...(why ? { why } : {}) };
  }
  const give = task.ledger.changes?.findLast((change) => change.kind === 'give');
  if (!give || give.by === agentId || give.before.assigneeId !== agentId) return undefined;
  const to = typeof give.after.assigneeId === 'string' ? give.after.assigneeId : undefined;
  return { by: give.by, how: 'given', at: give.at, ...(to ? { to } : {}) };
}

/**
 * tasks.update done/dropped on a task someone else already ended: why there is nothing to finish, with who ended it and
 * their reason (in Demo Workshop the owner's "done" came back as a silent success on a dropped to-do). Undefined while
 * it is open, or when `agentId` ended it itself (a repeat changes nothing).
 */
export function endedLine(s: Partial<Pick<RuntimeServices, 'org' | 'settings' | 'people'>>, task: Pick<Task, 'id' | 'title' | 'status' | 'createdBy' | 'ledger' | 'result'>, agentId: string): string | undefined {
  if (!isFinished(task.status)) return undefined;
  const { end, why } = ending(task);
  if (end?.by === agentId) return undefined;
  const who = end ? ` by ${nameOf(s, end.by)}` : '';
  return `${task.id} ${saidTitle(task.createdBy, task.title, 80)} is already ${task.status}${who}${why ? `: ${said(endedBy(task), why, 200)}` : ''}. There is nothing to finish: `
    + 'I make no further outside step for it and tell whoever needs to know what I already did.';
}

/**
 * For an agent's own `wf` (security/rpc-guard.ts), which cannot say which of its turns runs it: the line for the first
 * running turn of `agentId` whose task was taken from it; undefined when none was.
 */
export function takenTurnLine(s: Pick<RuntimeServices, 'dispatcher' | 'tasks'> & Partial<Pick<RuntimeServices, 'org' | 'settings' | 'people'>>, agentId: string): string | undefined {
  let runs: Array<{ agentId: string; taskId?: string }>;
  try { runs = s.dispatcher.activity(); } catch { return undefined; }
  for (const run of runs) {
    if (run.agentId !== agentId || !run.taskId) continue;
    let task: Task | undefined;
    try { task = s.tasks.get(run.taskId); } catch { continue; }
    const taken = task ? takenFrom(task, agentId) : undefined;
    if (task && taken) return takenLine(s, task, taken);
  }
  return undefined;
}

/** The one line for the agent's running turn: what happened, by whom, why, and that no outside step may follow. */
export function takenLine(s: Partial<Pick<RuntimeServices, 'org' | 'settings' | 'people'>>, task: Pick<Task, 'id' | 'title' | 'createdBy'>, taken: Taken): string {
  const what = taken.how === 'given' ? `given to ${taken.to ? nameOf(s, taken.to) : 'the person'}`
    : taken.how === 'done' ? 'finished' : taken.how;
  const why = taken.why ? `: ${said(taken.by, taken.why, 200)}` : '';
  return `${task.id} ${saidTitle(task.createdBy, task.title, 80)} was ${what} by ${nameOf(s, taken.by)}${why}. It is no longer mine to work on: `
    + 'make no further outside step for it (browser, computer, phone, account, secret, shell, message, spend); '
    + 'close only what I opened, tell whoever needs to know what I already did, and end this turn.';
}
