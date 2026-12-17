// The state a person sees on a task (plan tasks §2.3, rebuild tasks P6 – the chip in a chat line, TaskChip.tsx; one rule for
// every surface that says it in a word): Working (a live run), Needs you (a wait on the person, or a to-do of theirs – the
// task itself or an open part of it – that is due: shared/model/todo-later.ts needsYou), Paused (a wait on 'paused'),
// Waiting, Open, Done, Dropped. The viewer is 'human' on every connection (the runtime shows each viewer as 'human').
// Owns: that rule and its words (unit-tested in test/unit/ui/task-chip.test.ts). Never: imports the store, rpc or the DOM, or
// reads a clock – callers pass the time in.

import { HUMAN_ID } from '../../shared/ids.ts';
import { endOfToday, needsYou } from '../../shared/model/todo-later.ts';
import { isPaused, type Task, type TaskView } from '../../shared/model/tasks.ts';

export type TaskState = 'working' | 'needs-you' | 'paused' | 'waiting' | 'open' | 'done' | 'dropped';

export const TASK_STATE_WORDS: Record<TaskState, string> = {
  working: 'Working', 'needs-you': 'Needs you', paused: 'Paused', waiting: 'Waiting', open: 'Open', done: 'Done', dropped: 'Dropped',
};

type Part = Pick<Task, 'assigneeKind' | 'assigneeId' | 'status' | 'widget' | 'at' | 'createdBy' | 'kind' | 'id'>;
type Shown = Part & Pick<TaskView, 'waitingOn' | 'running'> & { steps?: readonly Part[] };

/** An unfinished to-do of the viewer that is due now (needsYou). */
function dueForMe(task: Part, now: number, dayEnd: number): boolean {
  const mine = task.assigneeKind === 'human' && (task.assigneeId === undefined || task.assigneeId === HUMAN_ID);
  return mine && task.kind !== 'quest' && (task.status === 'open' || task.status === 'waiting') && needsYou(task, now, dayEnd);
}

/** The state of `task` for the viewer at `now`; `zone` is the person's: the day the page's "Later" ends at (see the header). */
export function taskState(task: Shown, now: number, zone?: string): TaskState {
  const dayEnd = endOfToday(now, zone);
  if (task.status === 'done') return 'done';
  if (task.status === 'dropped') return 'dropped';
  if (task.running) return 'working';
  if (isPaused(task)) return 'paused';
  if (task.status === 'waiting' && task.waitingOn?.on === 'who' && task.waitingOn.who === HUMAN_ID) return 'needs-you';
  if (dueForMe(task, now, dayEnd) || (task.steps ?? []).some((part) => dueForMe(part, now, dayEnd))) return 'needs-you';
  return task.status === 'waiting' ? 'waiting' : 'open';
}
