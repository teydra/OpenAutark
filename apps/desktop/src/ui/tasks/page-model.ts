// The person's Tasks page, pure: only what is theirs (14.12.2026, owner: "I don't want to see the AI's to-dos – only what I
// still have to do, or what we tick off"). "To do" holds their open to-dos that are due and the work of others that waits
// for their answer; "Later" the to-dos of a later day; "Done today" what they finished since the day began. The AI's tasks
// and parts never list here – they stand on the agent's page and in the chats.
// Owns: these selections and their order. Never: the store, rpc, the DOM or a clock – callers pass tasks and times in.

import { HUMAN_ID } from '../../shared/ids.ts';
import { isLater } from '../../shared/model/todo-later.ts';
import { isPaused, type Task } from '../../shared/model/tasks.ts';

export const isOpen = (task: Pick<Task, 'status'>): boolean => task.status === 'open' || task.status === 'waiting';
/** The person's own (this device's person: no assignee id, or 'human'). */
export const isMine = (task: Pick<Task, 'assigneeKind' | 'assigneeId'>): boolean => task.assigneeKind === 'human' && (!task.assigneeId || task.assigneeId === HUMAN_ID);

/** Someone else's work that stands still until the person answers in its chat. */
export function waitsForMe(task: Task): boolean {
  const wait = task.waitingOn;
  return task.status === 'waiting' && !isMine(task) && !isPaused(task) && wait?.on === 'who' && wait.who === HUMAN_ID;
}

export interface MyLists {
  todo: Task[];
  later: Task[];
  done: Task[];
}

/** The three lists. `todo`: what waits for an answer first, then what others ask, then the person's own by time and age. */
export function myLists(tasks: Iterable<Task>, finished: readonly Task[], now: number, dayStart: number, dayEnd: number): MyLists {
  const mine: Task[] = [];
  const waiting: Task[] = [];
  const later: Task[] = [];
  const all = [...tasks];
  // Work a to-do of the person already asks about (a permission ask notes it) is that to-do, not a second row.
  const asked = new Set(all.filter((task) => isMine(task) && isOpen(task)).map((task) => task.ledger?.askedFor));
  for (const task of all) {
    if (!isOpen(task) || task.kind === 'quest') continue;
    if (isMine(task)) (isLater(task, now, dayEnd) ? later : mine).push(task);
    else if (waitsForMe(task) && !asked.has(task.id)) waiting.push(task);
  }
  const byTime = (a: Task, b: Task) => (a.at ?? dayEnd) - (b.at ?? dayEnd) || a.createdAt - b.createdAt;
  const own = (task: Task) => Number(task.createdBy === HUMAN_ID);
  mine.sort((a, b) => own(a) - own(b) || byTime(a, b));
  return {
    todo: [...waiting.sort(byTime), ...mine],
    later: later.sort(byTime),
    done: finished.filter((task) => task.kind !== 'quest' && task.status === 'done' && isMine(task) && (task.completedAt ?? 0) >= dayStart)
      .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)),
  };
}
