// What a person has under Tasks, pure: only what is theirs (14.12.2026, owner: "I don't want to see the AI's to-dos – only what I
// still have to do, or what we tick off"). "To do" holds their open to-dos that are due; "waiting" the work of others that
// stands still until they answer, a list of its own (31.12.2026: twelve such lines stood above his two to-dos); "Later" the
// to-dos of a later day; "Done today" what they finished since the day began. The AI's other tasks and parts never list here – they stand on the agent's page and in the chats. 22.12.2026 (2.1.103): one rule for the Tasks
// page and for what the agents are told stands there (runtime/context/people-lists.ts) – `who` is the person whose list it
// is: in an app always 'human' (its own person), in the runtime also a colleague's id.
// Owns: these selections and their order. Never: the store, rpc, the DOM or a clock – callers pass tasks and times in.

import { HUMAN_ID } from '../ids.ts';
import { isLater } from './todo-later.ts';
import { isFinished, isPaused, type Task } from './tasks.ts';

/** The person's own (no assignee id is 'human': this device's person). */
export const isMine = (task: Pick<Task, 'assigneeKind' | 'assigneeId'>, who: string = HUMAN_ID): boolean => task.assigneeKind === 'human' && (task.assigneeId || HUMAN_ID) === who;

/** Someone else's work that stands still until the person answers in its chat. */
export function waitsForMe(task: Task, who: string = HUMAN_ID): boolean {
  const wait = task.waitingOn;
  return task.status === 'waiting' && !isMine(task, who) && !isPaused(task) && wait?.on === 'who' && wait.who === who;
}

export interface MyLists {
  todo: Task[];
  waiting: Task[];
  later: Task[];
  done: Task[];
}

/** The four lists. `todo`: what others ask first, then the person's own, each by time and age. */
export function myLists(tasks: Iterable<Task>, finished: readonly Task[], now: number, dayStart: number, dayEnd: number, who: string = HUMAN_ID): MyLists {
  const mine: Task[] = [];
  const waiting: Task[] = [];
  const later: Task[] = [];
  const all = [...tasks];
  // Work a to-do of the person already asks about (a permission ask notes it) is that to-do, not a second row.
  const asked = new Set(all.filter((task) => isMine(task, who) && !isFinished(task.status)).map((task) => task.ledger?.askedFor));
  for (const task of all) {
    if (isFinished(task.status) || task.kind === 'quest') continue;
    if (isMine(task, who) && task.ledger?.hidden) continue; // its agent needs nothing of them now (tasks.save shown)
    if (isMine(task, who)) (isLater(task, now, dayEnd) ? later : mine).push(task);
    else if (waitsForMe(task, who) && !asked.has(task.id)) waiting.push(task);
  }
  const byTime = (a: Task, b: Task) => (a.at ?? dayEnd) - (b.at ?? dayEnd) || a.createdAt - b.createdAt;
  const own = (task: Task) => Number(task.createdBy === who);
  mine.sort((a, b) => own(a) - own(b) || byTime(a, b));
  return {
    todo: mine,
    waiting: waiting.sort(byTime),
    later: later.sort(byTime),
    done: finished.filter((task) => task.kind !== 'quest' && task.status === 'done' && isMine(task, who) && (task.completedAt ?? 0) >= dayStart)
      .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)),
  };
}
