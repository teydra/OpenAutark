// Pure helpers behind the person's to-dos (split out of tasks/model.ts): a to-do's label (the notice band's words too)
// and where a widget's answer goes.
// Owns: these rules (unit-tested in test/unit/ui/tasks-model.test.ts and todo-model.test.ts).
// Never: imports the store, rpc or the DOM – callers pass data in, so tests run in Node.

import type { Task } from '../../shared/model/tasks.ts';

// ------------------------------------------------------------------ labels

/** Row label of a to-do: its title (the same words on the Tasks page, a chip and the notice band). identity-sync P5: a
 *  person joins with the Company ID and Accept, so there is no join-request to-do to say as a sentence any more. */
export function todoLabel(task: Pick<Task, 'title' | 'widget' | 'createdBy'>): string {
  return task.title;
}

/** Where an answer from the list goes (structurally an AskTarget of blocks/ask.ts). */
export function askTargetOf(task: Pick<Task, 'id'>): { kind: 'task'; taskId: string } {
  return { kind: 'task', taskId: task.id };
}
