// When a task last really moved, for the views that show how long work has been quiet (team activity).
// Owns: that one reading. Never: I/O or status changes.

import type { Task } from './tasks.ts';

/** When the task last really moved (its ledger's movedAt, else when it was made). */
export function movedAt(task: Pick<Task, 'ledger' | 'createdAt'>): number {
  return task.ledger?.movedAt ?? task.createdAt;
}
