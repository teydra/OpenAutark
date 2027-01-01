// The start message of a task's room (04.12.2026, owner: "with a start message – the owner's first text, or the AI's text
// that started it"): the task itself as its creator's message, drawn from the task's row – never stored a second time, so a
// rename shows at once and an old task needs nothing. One rule: the person's own words on their side, an agent's title and
// notes with "Done when", the task's files as attachments, the person's own open to-do (and an answered ask with no chat line,
// whose answer is nowhere else) with its tool under it; none for an
// ask whose own line stands in the room (the asker's message with its block is the start); none of the maker's words when
// the room already holds them as their own message (wordsStand) or as the
// quoted message the task was made from (quotedRequest – then the task's files stand under that message's writer).
// 22.12.2026: a part that is a person's to-do and has no line of its own there (a person gave it, or its asker's could not be
// written) is drawn the same way in its task's chat, where it was made (partStarts) – the chat is the only place it can be read.
// An agent's part has none: its task's chat starts with its task.
// Owns: startOf, partStarts. Never: draws (TaskStart.tsx), or decides where the room's lines come from.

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

type RoomLine = Pick<Message, 'kind' | 'authorKind' | 'authorId' | 'taskId' | 'state' | 'createdAt'> & Partial<Pick<Message, 'meta' | 'attachments' | 'id'>>;

/** The room's line that quotes the message this task was made from as the request (kept-line.ts requestOf). */
const quotedRequest = <L extends RoomLine>(task: Pick<Task, 'id' | 'createdBy'>, lines: readonly L[]): L | undefined => lines.find((item) => requestOf(task, item) !== undefined);
/** Who wrote the message such a line quotes. */
const quotedAuthor = (line: RoomLine | undefined): string | undefined => (line?.meta?.status?.details?.quote as { authorId: string } | undefined)?.authorId;

/** The message id a drawn start is found under in its room (tasks/jump.ts, MessageList.tsx). */
export const startIdOf = (taskId: string): string => `start_${taskId}`;

/** A jump to a part's start waits for the room's task while this window does not hold it yet: its row names the parts (3.1.32). */
export const startOnItsWay = (messageId: string, roomTaskHeld: boolean): boolean => !roomTaskHeld && messageId.startsWith(startIdOf(''));

/** How long after its task a person's words can be written and still be the request (tasks/quick.ts writes them right after the row). */
const WITH_THE_TASK_MS = 60_000;

/**
 * Whether the room already holds its maker's words as their own message (runtime tasks/quick.ts firstLine: a line typed on
 * the Tasks page, the float bar or a phone): then the start draws no second bubble of them – only the to-do's tool, if
 * any. Looked at: the first line somebody wrote. A system line ('status': "the person → Manager") is nobody's words and
 * stands before them when the task was handed on as it was made (08.12.2026: looking at the room's very first line showed
 * every such request twice). Only a person's line written with the task counts: a later message is no request, and an
 * agent's task keeps its title and notes. A part's words stand somewhere in its task's chat, not at its beginning.
 */
function wordsStand<L extends RoomLine>(task: Pick<Task, 'id' | 'parentId' | 'createdBy' | 'createdAt'>, lines: readonly L[]): L | undefined {
  const theirs = (line: RoomLine) => line.kind === 'text' && line.authorKind === 'human' && line.authorId === task.createdBy
    && line.taskId === task.id && line.createdAt - task.createdAt < WITH_THE_TASK_MS;
  if (task.parentId) return lines.find(theirs);
  const first = lines.find((line) => line.kind !== 'status' && line.state !== 'sending');
  return first && theirs(first) ? first : undefined;
}

/** The start of room `roomId` for its task (see the header), or null when the room has none of its own. `lines`: the room's lines from its first on. */
export function startOf(task: StartTask, roomId: string, lines: readonly RoomLine[] = []): TaskStartView | null {
  if (task.parentId ? (task.id !== roomId && task.parentId !== roomId) || task.assigneeKind !== 'human' : task.id !== roomId) return null; // an agent's part: its task's chat starts with its task (a part's own old thread with none)
  if (task.parentId === roomId && task.messageId && !task.conversationId) return null;
  // Older versions wrote a personal ask into the quest. When its own room has loaded
  // without that line, draw the question and controls from the task instead.
  if (task.messageId && lineRoomOf(task) === roomId && (!task.parentId || task.id !== roomId || lines.some(line => line.id === task.messageId))) return null; // an ask: its asker's line stands here (a tool ask names no chat)
  // An ask with no chat line (e.g. a security request, tasks/approval-todo.ts) is answered here: its tool stays and says the answer; so does one whose line and answer stand in its quest's chat.
  const tool = isMine(task) && task.kind !== 'quest' && (!isFinished(task.status) || (madeAsAsk(task) && (!task.messageId || (task.parentId !== undefined && task.id === roomId))));
  const quoted = quotedRequest(task, lines);
  const typed = wordsStand(task, lines);
  const stands = quoted ?? typed;
  // A stored message carries its files, a quote holds words only: under a quote stand the task's files no line here holds.
  const files = typed && !quoted ? [] : (task.files ?? []).filter((file) => !quoted || !lines.some((line) => line.attachments?.some((held) => held.fileId === file.fileId)));
  if (stands && !tool && !files.length) return null;
  const body = stands ? '' : [task.title.trim(), task.notes.trim(), task.doneWhen?.trim() ? `**Done when:** ${task.doneWhen.trim()}` : '']
    .filter(Boolean).join('\n\n');
  const authorId = (files.length || !typed ? quotedAuthor(quoted) : undefined) ?? task.createdBy;
  return { authorId, own: authorId === HUMAN_ID, at: task.parentId && stands ? stands.createdAt : task.createdAt, body, files, tool }; // a part's tool stands at its words
}

/** The parts of room `roomId` that have a start of their own there (startOf), oldest first: where each stands among the room's lines. */
export function partStarts(parts: readonly StartTask[], roomId: string, lines: readonly RoomLine[]): Array<{ id: string; at: number }> {
  return parts.flatMap((part) => { const start = startOf(part, roomId, lines); return start ? [{ id: part.id, at: start.at }] : []; }).sort((a, b) => a.at - b.at);
}
