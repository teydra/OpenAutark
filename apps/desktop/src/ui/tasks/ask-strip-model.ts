// Where an ask's line stands (the chat strip is gone, 12.12.2026 – rebuild B item 6: an ask lives in its own message,
// and the message names its task with one chip, see ask-task-row.ts). Pure.
// Owns: lineRoomOf. Never: imports the store, rpc or the DOM.

import type { TaskView } from '../../shared/model/tasks.ts';

/** The chat an ask's line stands in: its message's chat, else its task's room (a part's is its task's). */
export const lineRoomOf = (todo: Pick<TaskView, 'id' | 'parentId' | 'conversationId'>): string => todo.conversationId ?? todo.parentId ?? todo.id;
