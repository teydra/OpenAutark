// Task ownership and filtering shared by the task surfaces, and a row of the Tasks page's index as a view.
// Owns: these rules. Never: imports the store, rpc or the DOM, or reads a clock – callers pass data and the time in.

import { isFinished, type Task, type TaskView } from '../../shared/model/tasks.ts';

export { isFinished };

/** A row of the index as the menus and widgets take it (a quest's step copy has no view fields). */
export function asView(task: Task | TaskView): TaskView {
  return 'steps' in task ? task : { ...task, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false };
}

/** F-52: 'person' – another human of the organisation (on a person's device the CEO is the person 'owner'). */
export type Owner = { kind: 'team' } | { kind: 'agent'; id: string } | { kind: 'human' } | { kind: 'person'; id: string };

export function ownerOf(task: Pick<Task, 'assigneeKind' | 'assigneeId'>): Owner {
  if (task.assigneeKind === 'human') return task.assigneeId && task.assigneeId !== 'human' ? { kind: 'person', id: task.assigneeId } : { kind: 'human' };
  if (task.assigneeKind === 'agent' && task.assigneeId) return { kind: 'agent', id: task.assigneeId };
  return { kind: 'team' };
}

/** The owner filter (?owner=, O5): 'team' (no owner), an agent or person id, or anyone (undefined). */
export function ownedBy(task: Pick<Task, 'assigneeKind' | 'assigneeId'>, owner: string | undefined): boolean {
  return !owner || (owner === 'team' ? task.assigneeKind === 'team' : task.assigneeId === owner);
}

