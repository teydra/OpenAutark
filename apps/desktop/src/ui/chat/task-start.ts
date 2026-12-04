// The start message of a task's room (04.12.2026, owner: "with a start message – the owner's first text, or the AI's text
// that started it"): the task itself as its creator's message, drawn from the task's row – never stored a second time, so a
// rename shows at once and an old task needs nothing. One rule: the person's own words on their side, an agent's title and
// notes with "Done when", the task's files as attachments, the person's own open to-do with its tool under it; none for an
// ask whose own line stands in the room (the asker's message with its block is the start) and none for a part (it opens
// its task's chat).
// Owns: startOf. Never: draws (TaskStart.tsx), or decides where the room's lines come from.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { isFinished, type Task } from '../../shared/model/tasks.ts';
import { lineRoomOf } from '../tasks/ask-strip-model.ts';
import { isMine } from '../tasks/page-model.ts';

export interface TaskStartView {
  authorId: string;
  /** The person wrote it: their bubble, on their side. */
  own: boolean;
  at: number;
  /** Markdown: the title, the notes, "Done when: …". */
  body: string;
  files: readonly Attachment[];
  /** The person's own open to-do: its tool (TodoWidget) stands under the message. */
  tool: boolean;
}

type StartTask = Pick<Task, 'id' | 'parentId' | 'kind' | 'title' | 'notes' | 'doneWhen' | 'files' | 'createdBy' | 'createdAt' | 'messageId' | 'conversationId' | 'assigneeKind' | 'assigneeId' | 'status'>;

/** The start of room `roomId` for its task (see the header), or null when the room has none of its own. */
export function startOf(task: StartTask, roomId: string): TaskStartView | null {
  if (task.parentId || task.id !== roomId) return null; // a part: its task's chat starts with its task (its own old thread with none)
  if (task.messageId && lineRoomOf(task) === roomId) return null; // an ask: its asker's line stands here (a tool ask names no chat)
  const body = [task.title.trim(), task.notes.trim(), task.doneWhen?.trim() ? `**Done when:** ${task.doneWhen.trim()}` : '']
    .filter(Boolean).join('\n\n');
  return {
    authorId: task.createdBy,
    own: task.createdBy === HUMAN_ID,
    at: task.createdAt,
    body,
    files: task.files ?? [],
    tool: isMine(task) && task.kind !== 'quest' && !isFinished(task.status),
  };
}
