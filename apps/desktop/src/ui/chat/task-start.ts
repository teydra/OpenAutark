// The start message of a task's room (04.12.2026, owner: "with a start message – the owner's first text, or the AI's text
// that started it"): the task itself as its creator's message, drawn from the task's row – never stored a second time, so a
// rename shows at once and an old task needs nothing. One rule: the person's own words on their side, an agent's title and
// notes with "Done when", the task's files as attachments, the person's own open to-do (and an answered ask with no chat line,
// whose answer is nowhere else) with its tool under it; none for an
// ask whose own line stands in the room (the asker's message with its block is the start) and none for a part (it opens
// its task's chat); none of the maker's words when the room already holds them as their own message (wordsStand) or as the
// quoted message the task was made from (quotedRequest – then the task's files stand under that message's writer).
// Owns: startOf. Never: draws (TaskStart.tsx), or decides where the room's lines come from.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Attachment, Message } from '../../shared/model/chat.ts';
import { requestOf } from '../../shared/model/kept-line.ts';
import { isFinished, type Task } from '../../shared/model/tasks.ts';
import { lineRoomOf } from '../tasks/ask-task-row.ts';
import { madeAsAsk } from '../blocks/ask.ts';
import { isMine } from '../../shared/model/person-lists.ts';

export interface TaskStartView {
  authorId: string;
  /** The person wrote it: their bubble, on their side. */
  own: boolean;
  at: number;
  /** Markdown: the title, the notes, "Done when: …". */
  body: string;
  files: readonly Attachment[];
  /** The person's own open to-do (an ask with no chat line also when answered): its tool (TodoWidget) stands under the message. */
  tool: boolean;
}

type StartTask = Pick<Task, 'id' | 'parentId' | 'kind' | 'title' | 'notes' | 'doneWhen' | 'files' | 'createdBy' | 'createdAt' | 'messageId' | 'conversationId' | 'assigneeKind' | 'assigneeId' | 'status' | 'widget'>;

type RoomLine = Pick<Message, 'kind' | 'authorKind' | 'authorId' | 'taskId' | 'state' | 'createdAt'> & Partial<Pick<Message, 'meta' | 'attachments'>>;

/** Who wrote the message this task was made from, when the room quotes it as the request (kept-line.ts requestOf). */
function quotedRequest(task: Pick<Task, 'id' | 'createdBy'>, lines: readonly RoomLine[]): { authorId: string } | undefined {
  const line = lines.find((item) => requestOf(task, item) !== undefined);
  return line?.meta?.status?.details?.quote as { authorId: string } | undefined;
}

/** How long after its task a person's words can be written and still be the request (tasks/quick.ts writes them right after the row). */
const WITH_THE_TASK_MS = 60_000;

/**
 * Whether the room already holds its maker's words as their own message (runtime tasks/quick.ts firstLine: a line typed on
 * the Tasks page, the float bar or a phone): then the start draws no second bubble of them – only the to-do's tool, if
 * any. Looked at: the first line somebody wrote. A system line ('status': "the person → Manager") is nobody's words and
 * stands before them when the task was handed on as it was made (08.12.2026: looking at the room's very first line showed
 * every such request twice). Only a person's line written with the task counts: a later message is no request, and an
 * agent's task keeps its title and notes.
 */
export function wordsStand(task: Pick<Task, 'id' | 'createdBy' | 'createdAt'>, lines: readonly RoomLine[]): boolean {
  const first = lines.find((line) => line.kind !== 'status' && line.state !== 'sending');
  return first !== undefined && first.kind === 'text' && first.authorKind === 'human' && first.authorId === task.createdBy
    && first.taskId === task.id && first.createdAt - task.createdAt < WITH_THE_TASK_MS;
}

/** The start of room `roomId` for its task (see the header), or null when the room has none of its own. `lines`: the room's lines from its first on. */
export function startOf(task: StartTask, roomId: string, lines: readonly RoomLine[] = []): TaskStartView | null {
  if (task.parentId || task.id !== roomId) return null; // a part: its task's chat starts with its task (its own old thread with none)
  if (task.messageId && lineRoomOf(task) === roomId) return null; // an ask: its asker's line stands here (a tool ask names no chat)
  // An ask with no chat line (e.g. a security request, tasks/approval-todo.ts) is answered here: its tool stays and says the answer.
  const tool = isMine(task) && task.kind !== 'quest' && (!isFinished(task.status) || (madeAsAsk(task) && !task.messageId));
  const quoted = quotedRequest(task, lines);
  const typed = wordsStand(task, lines);
  const stands = quoted !== undefined || typed;
  // A stored message carries its files, a quote holds words only: under a quote stand the task's files no line here holds.
  const files = typed && !quoted ? [] : (task.files ?? []).filter((file) => !quoted || !lines.some((line) => line.attachments?.some((held) => held.fileId === file.fileId)));
  if (stands && !tool && !files.length) return null;
  const body = stands ? '' : [task.title.trim(), task.notes.trim(), task.doneWhen?.trim() ? `**Done when:** ${task.doneWhen.trim()}` : '']
    .filter(Boolean).join('\n\n');
  const authorId = (files.length || !typed ? quoted?.authorId : undefined) ?? task.createdBy;
  return { authorId, own: authorId === HUMAN_ID, at: task.createdAt, body, files, tool };
}
