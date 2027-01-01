// The task an ask message belongs to (rebuild B item 6, 12.12.2026: the ask goes in its message, not a strip above the
// composer). From the tasks already in the cache – no second record: the to-do anchored to the message gives its task
// (its parent, else itself). Nothing in the task's own room (the room is the task), nothing for a reminder or mini-app.
// Also the chat an ask's line stands in (lineRoomOf).
// Owns: these lookups (test/unit/task-center/ask-task-row.test.ts). Never: imports the store, rpc or the DOM.

import { roomOf, type TaskView } from '../../shared/model/tasks.ts';

type AskTodo = Pick<TaskView, 'id' | 'parentId' | 'messageId' | 'assigneeKind' | 'widget'>;

/** A message names each distinct task at most once, even when it contains several asks. */
export function askTaskIds(todos: readonly AskTodo[], messageId: string, chatId: string): string[] {
  const ids = new Set<string>();
  for (const todo of todos) {
    if (todo.messageId !== messageId || todo.assigneeKind !== 'human' || String(todo.widget?.type) === 'app') continue;
    const taskId = todo.parentId ?? todo.id;
    if (taskId !== chatId) ids.add(taskId);
  }
  return [...ids];
}

/** The chat an ask's line stands in: its message's chat, else its task's room. */
export const lineRoomOf = (todo: Pick<TaskView, 'id' | 'parentId' | 'conversationId'> & Partial<Pick<TaskView, 'assigneeKind'>>): string => todo.conversationId ?? roomOf(todo);
