// Waits on tasks: a task that comes after other tasks (Task.dependsOn) waits on them (waitingOn on 'task'), and so does a
// task its owner set waiting on tasks (tasks.update on: task). When the last of them is done, dropped or removed it is
// open again – a quiet "Ready: …" line, its agent owner hears how it ended (once for all of its tasks that one end opened:
// fifteen asks after a release are one turn, not fifteen); a person whose to-do it is hears once that it is theirs now, with
// what came out before it (rebuild tasks P2, walk-through A: Needs you, one notice – it opens the task). It orders work and
// holds nothing back: anyone may open such a task at any time.
// A pause keeps such a wait (heldBy) and its end brings it back (endPause).
// Owns: the checks of a list, the wait it causes and its end. Never: replaces another wait or a pause, or wakes anyone for
// a task that was finished meanwhile.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { said, saidTitle } from '../../shared/text/plugin-label.ts';
import { isFinished, isPaused, type Task, ownerOf } from '../../shared/model/tasks.ts';
import type { Db } from '../db/database.ts';
import type { TaskServiceImpl } from './service.ts';
import { tell } from './give.ts';
import { noticeTitle } from './names.ts';

export const MAX_DEPENDS = 20;
const MAX_WALK = 1000;

type Repo = Pick<TaskServiceImpl['repo'], 'get'>;

/** The list to store for task `id` (undefined: not created yet) under `parentId`: known tasks, none it is part of, no loop. */
export function checkDepends(repo: Repo, id: string | undefined, parentId: string | undefined, ids: readonly string[]): string[] {
  const list = [...new Set(ids)];
  if (list.length > MAX_DEPENDS) throw new WorkforceError('bad_request', `A task can come after at most ${MAX_DEPENDS} tasks.`);
  for (const given of list) if (!repo.get(given)) throw new WorkforceError('not_found', `Task ${given} not found.`, { details: { taskId: given } });
  checkLoop(repo, id, parentId, list);
  return list;
}

/** What a task comes after: its list and the tasks it waits on now, or waited on when it was paused. */
export function comesAfter(task: Pick<Task, 'status' | 'waitingOn' | 'dependsOn'> | undefined): string[] {
  return task ? [...(task.dependsOn ?? []), ...(task.status === 'waiting' ? task.waitingOn?.ids ?? [] : [])] : [];
}

/**
 * A pause keeps a wait on tasks as `ids`: those `dependsOn` does not list – the list stays on the task and may still
 * change. `[]` says "it waited", which a task opened by hand despite its list did not.
 */
export function heldBy(task: Pick<Task, 'status' | 'waitingOn' | 'dependsOn'>): { ids?: string[] } {
  return waitsOnTasks(task) ? { ids: (task.waitingOn!.ids ?? []).filter((id) => !task.dependsOn?.includes(id)) } : {};
}

/** A pause ends: a wait it kept is on again unless its tasks ended meanwhile, else the task is open. */
export function endPause(repo: Repo, draft: Task, now: number): void {
  if (!isPaused(draft) || !draft.waitingOn!.ids) { draft.status = 'open'; delete draft.waitingOn; return; }
  draft.waitingOn = { ...draft.waitingOn!, on: 'task' };
  delete draft.waitingOn.who;
  applyDepends(repo, draft, draft.dependsOn ?? [], now);
}

/** Throws when `ids`, followed along what each comes after, lead back to task `id` or to `parentId`. */
export function checkLoop(repo: Repo, id: string | undefined, parentId: string | undefined, ids: readonly string[]): void {
  const seen = new Set<string>();
  const queue = [...ids];
  while (queue.length) {
    const next = queue.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    if (seen.size > MAX_WALK) throw new WorkforceError('bad_request', 'This chain of tasks is too long to check.');
    if (next === id || next === parentId) throw new WorkforceError('bad_request', 'A task cannot come after itself or after a task it is part of.');
    queue.push(...comesAfter(repo.get(next)));
  }
}

/** What is still unfinished of `ids`. */
function unfinished(repo: Repo, ids: readonly string[]): Task[] {
  return ids.flatMap((id) => { const task = repo.get(id); return task && !isFinished(task.status) ? [task] : []; });
}

const waitsOnTasks = (task: Pick<Task, 'status' | 'waitingOn'>): boolean => task.status === 'waiting' && task.waitingOn?.on === 'task';
const afterWhy = (tasks: readonly Task[]): string => `After: ${tasks.map((task) => excerpt(task.title, 60)).join(', ')}`;

/** Sets the list on a task about to be written: an open one waits while one is unfinished; a list with nothing left ends that wait. */
export function applyDepends(repo: Repo, draft: Task, ids: readonly string[], now: number): void {
  const waited = waitsOnTasks(draft) ? (draft.waitingOn!.ids ?? []).filter((id) => !draft.dependsOn?.includes(id)) : []; // tasks waited on stay waited on
  if (ids.length) draft.dependsOn = [...ids]; else delete draft.dependsOn;
  const left = unfinished(repo, [...new Set([...ids, ...waited])]);
  if (left.length) {
    if (isPaused(draft)) draft.waitingOn = { ...draft.waitingOn!, ids: draft.waitingOn!.ids ?? [] }; // the pause keeps it: its end brings the wait back
    if (draft.status !== 'open' && !waitsOnTasks(draft)) return;
    draft.status = 'waiting';
    draft.waitingOn = { on: 'task', ids: left.map((task) => task.id), why: afterWhy(left), since: draft.waitingOn?.since ?? now };
    return;
  }
  if (!waitsOnTasks(draft)) return;
  draft.status = 'open';
  delete draft.waitingOn;
}

/** The tasks that wait for this one to end, or name it as something they come after. */
export function waitingOnTask(db: Pick<Db, 'all'>, id: string): string[] {
  return db.all<{ id: string }>(
    `SELECT id FROM tasks WHERE depends_on LIKE ? OR (status = 'waiting' AND waiting_on LIKE ?)`,
    [`%"${id}"%`, `%"${id}"%`]).map((row) => row.id);
}

/**
 * `ended` finished or went: every task that waits on it waits for one less, or is open again – and the agent owner of
 * those that opened hears it once, all of its opened tasks in one word (R1.10), unless that owner already heard the answer.
 */
export function waitsEnded(t: TaskServiceImpl, ended: Task, how: 'done' | 'dropped' | 'removed', alreadyTold?: string): void {
  const owners = new Map<string, Task[]>();
  for (const id of waitingOnTask(t.s.db, ended.id)) {
    try {
      if (how === 'removed') unlist(t, id, ended.id);
      const opened = stepOn(t, id, ended);
      if (opened?.assigneeKind === 'agent' && opened.assigneeId) owners.set(opened.assigneeId, [...(owners.get(opened.assigneeId) ?? []), opened]);
      else if (opened?.assigneeKind === 'human') tellReady(t, opened, ended, how);
    } catch (error) {
      t.s.log?.warn('a task waiting on another was not released', { taskId: id, after: ended.id, error: String(error) });
    }
  }
  for (const [owner, opened] of owners) if (owner !== alreadyTold) tellOpened(t, owner, ended, how, opened);
}

/** A removed task leaves every list that named it: recovery wants each listed one. A row only missing here (not synced yet) stays listed. */
function unlist(t: TaskServiceImpl, id: string, gone: string): void {
  const list = t.repo.get(id)?.dependsOn;
  if (list?.includes(gone)) t.emit(t.mutate(id, (draft) => { draft.dependsOn = list.filter((item) => item !== gone); }));
}

/** A synced completion may bypass local finish(); let the waiting task's home repair that edge. */
export function recoverDepends(t: TaskServiceImpl, task: Task): void {
  if (!waitsOnTasks(task)) return;
  const ids = [...new Set([...(task.dependsOn ?? []), ...(task.waitingOn?.ids ?? [])])];
  const predecessors = ids.map((id) => t.repo.get(id));
  if (!predecessors.length || !predecessors.every((item) => item && isFinished(item.status))) return;
  const ended = predecessors.at(-1)!;
  const opened = stepOn(t, task.id, ended), how = ended.status === 'dropped' ? 'dropped' : 'done';
  if (opened?.assigneeKind === 'agent' && opened.assigneeId) tellOpened(t, opened.assigneeId, ended, how, [opened]);
  else if (opened?.assigneeKind === 'human') tellReady(t, opened, ended, how);
}

/** One step on: a shorter wait, or – after the last one – the task open again (returned). */
function stepOn(t: TaskServiceImpl, id: string, ended: Task): Task | undefined {
  const task = t.repo.get(id);
  if (!task || isPaused(task) || !waitsOnTasks(task)) return undefined; // a pause, or a wait on something else, stays
  const quest = task.parentId ? t.repo.get(task.parentId) : undefined;
  if (quest && isFinished(quest.status)) return undefined; // its quest is closing it: that close keeps this wait, a reopen brings it back
  const rest = [...new Set([...(task.dependsOn ?? []), ...(task.waitingOn!.ids ?? [])])].filter((item) => item !== ended.id);
  const waits = rest.filter((item) => { const row = t.repo.get(item); return !row || !isFinished(row.status); }); // a row not synced here yet still counts
  const left = unfinished(t.repo, rest);
  const now = t.s.clock.now();
  if (waits.length) {
    const relabel = left.length && task.waitingOn!.why?.startsWith('After: ') ? { why: afterWhy(left) } : {}; // a written reason stays
    t.emit(t.mutate(id, (draft) => { draft.waitingOn = { ...draft.waitingOn!, ids: waits, ...relabel }; }));
    return undefined;
  }
  const opened = t.mutate(id, (draft) => {
    draft.status = 'open';
    delete draft.waitingOn;
    draft.ledger = { ...draft.ledger, movedAt: now };
  });
  t.line(opened, { type: 'note', text: `Ready: ${excerpt(opened.title, 60)}`, details: { taskId: id } }, SYSTEM_ID);
  t.emit(opened);
  return opened;
}

/** The owner hears how `ended` went and which of its tasks are free now: one task – with that task; several – in one wake. */
function tellOpened(t: TaskServiceImpl, owner: string, ended: Task, how: 'done' | 'dropped' | 'removed', opened: Task[]): void {
  const word = how === 'done' ? `done${ended.result?.summary ? `: ${said(ended.result.plugin, ended.result.summary, 400)}` : ''}` : how;
  const title = (task: Task) => saidTitle(task.createdBy, task.title, 80);
  const [first] = opened;
  if (opened.length === 1) {
    tell(t.s, owner, { reason: 'child', taskId: first.id, note: `${title(ended)}, which my task ${title(first)} waited on, is ${word}. Nothing else is ahead of it.` });
    return;
  }
  const quest = opened.every((task) => task.parentId && task.parentId === first.parentId) ? first.parentId : undefined; // their one quest, else none
  const list = opened.map((task) => `${title(task)} (${task.id})`).join(', ');
  tell(t.s, owner, { reason: 'child', key: `after:${ended.id}`, ...(quest ? { taskId: quest } : {}), note: `${title(ended)}, which ${opened.length} of my tasks waited on, is ${word}. Nothing else is ahead of them: ${list}.` });
}

/** A person's to-do that is free now: they hear it once, with what came out before it – the notice opens the task. */
function tellReady(t: TaskServiceImpl, todo: Task, ended: Task, how: 'done' | 'dropped' | 'removed'): void {
  const before = how === 'done' ? (ended.result?.summary ? `: ${excerpt(ended.result.summary, 200)}` : ' is done.') : ` was ${how}.`;
  tell(t.s, ownerOf(todo), { kind: 'todo', title: `Ready: ${noticeTitle(todo)}`, body: `"${excerpt(ended.title, 60)}"${before}`, taskId: todo.id, ...(todo.priority > 0 ? { urgent: true } : {}) }, todo);
}
