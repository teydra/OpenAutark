// The step from a unit to what the page shows, per kind (phone-local 02.12.2026, identity-sync §3.7 "the page reads only its
// local store"): a unit's state is the row as it travels (runtime/devices/sync/tables.ts), read with the one reading every
// device uses (shared/model/from-row.ts) – a line, a chat with its members, a task, an agent, a person. What a row leaves
// behind on its PC is the phone's own: a line's place is its time (lib/chat-order.ts placedLocally), and a chat's summary is
// made here from what the store holds – its newest line's time and place, the person's unread lines after the line their
// read mark names ('reads' unit, else the member's read_id in the chat's row), its open tasks and whether it is a task's room.
// Who works (`running`) is live, never stored: lib/task-map.ts lays it over from the activity.
// Owns: these per-kind rules. Never: I/O, signals or the store itself (pwa/local-page.ts applies them).

import { HUMAN_ID, madeAt } from '../../shared/ids.ts';
import { callLine, previewable } from '../../shared/model/call.ts';
import { compact, toConversation, toMember, toMessage, toTask } from '../../shared/model/from-row.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import type { ConversationSummary, Member, Message } from '../../shared/model/chat.ts';
import { giverOf, type TaskView } from '../../shared/model/tasks.ts';
import { chatSection } from '../../shared/text/chat-sections.ts';
import { isFinished, onlyFinished } from '../../shared/text/chat-marks.ts';
import { isSending, placedLocally } from '../lib/chat-order.ts';

type Row = Record<string, unknown>;

/** The kinds the page reads from its store; a PC notes them before it answers a phone (runtime/devices/sync/serve.ts). */
export const PAGE_KINDS = ['people', 'conversations', 'agents', 'tasks', 'messages', 'reads'] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

/** A line as the page shows it, at its place on this phone. */
export const lineOf = (row: Row): Message => placedLocally(toMessage(row));

/** A task as the page's task map holds it: its steps are rows of their own (lib/task-map.ts), `running` is laid over there. */
export function taskOf(row: Row, chatTitle: (id: string) => string | undefined): TaskView {
  const task = toTask(row);
  return { ...task, steps: [], progress: { done: 0, total: 0 }, conversationTitle: task.conversationId ? chatTitle(task.conversationId) ?? '' : '', running: false };
}

/** A chat's title as its row names it (a task's conversationTitle). */
export const chatTitleOf = (row: Row | undefined): string | undefined => (row && typeof row.title === 'string' ? row.title : undefined);

/** The read marks a 'reads' unit carries: member → the id of the last line they read. */
export function marksOf(state: Row | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of Array.isArray(state?.reads) ? state.reads as unknown[] : []) {
    if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') out.set(pair[0], pair[1]);
  }
  return out;
}

/** What a chat's summary is made from besides its row. */
export interface ChatFacts {
  /** The chat's line list as the page holds it (lines on their way among them: they count for nothing here). */
  lines: readonly Message[];
  /** The id of the last line the person read ('reads' unit), if any. */
  readId?: string;
  /** Read marks reach this device (the owner's own devices – B-078); else no unread count is made up. */
  marks: boolean;
  /** Its open top-level tasks; the page's tasks (one with its id makes it a task's room, a line names its task). */
  openTasks: number;
  tasks: ReadonlyMap<string, TaskView>;
}

/** The members as chats.list gives them: those who did not leave, by their join, the person first. */
function membersOf(row: Row, readAt: number): Member[] {
  const raw = Array.isArray(row.members) ? row.members as Row[] : [];
  return raw.map((member) => toMember({ ...member, conversation_id: row.id, ...(member.member_id === HUMAN_ID ? { read_seq: readAt } : {}) }))
    .filter((member) => member.leftAt === undefined)
    .sort((a, b) => a.joinedAt - b.joinedAt || Number(a.kind !== 'human') - Number(b.kind !== 'human') || (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0));
}

/**
 * A chat's summary (the row chats.list gives, runtime/chat/service.ts) from its row and what the store holds: unread are the
 * person's lines to read after their read mark – shown, not streaming, not their own, not silent (but for the end of a task
 * they gave, as on the PC: runtime/chat/task-done-news.ts) – in a chat of the main list.
 * A read mark can name a line that is not here: the PC does not move it when that line is deleted. Its id says when the line
 * was written, so what stood before it stays read, and a line older than the window leaves every line of the window new.
 */
export function chatOf(row: Row, facts: ChatFacts): ConversationSummary {
  const stored = facts.lines.filter((line) => !isSending(line));
  const read = facts.readId ?? readIdOf(row);
  let at = stored.findIndex((line) => line.id === read); // counted by place in the list: lines of one tick share their time
  if (at < 0 && read) { const made = madeAt(read) ?? 0; at = stored.findLastIndex((line) => line.seq < made); }
  const readAt = stored[at]?.seq ?? 0;
  const members = membersOf(row, readAt);
  const newest = stored[stored.length - 1];
  let shown: Message | undefined;
  for (let i = stored.length - 1; i >= 0 && !shown; i--) if (previewable(stored[i])) shown = stored[i];
  const counts = facts.marks && members.some((member) => member.memberId === HUMAN_ID) && (isMeeting(toConversation(row).settings) || chatSection({ settings: toConversation(row).settings, members }) === 'main');
  const news = (line: Message): boolean => {
    const task = line.meta.status?.type === 'task_done' ? facts.tasks.get(line.taskId ?? '') : undefined;
    return !!task && (giverOf(task) === HUMAN_ID || !!task.ledger.givers?.includes(HUMAN_ID));
  };
  const unread = counts ? stored.slice(at + 1).filter((line) => (!line.silent || news(line)) && line.state !== 'streaming' && line.authorId !== HUMAN_ID && !callLine(line)) : [];
  const room = facts.tasks.get(String(row.id));
  const important = unread.filter((line) => line.priority === 'important' && !isFinished(line)).length;
  return compact({
    ...toConversation(row),
    lastSeq: newest?.seq ?? 0,
    lastMessageAt: shown?.createdAt,
    members,
    unread: unread.length,
    ...(important ? { importantUnread: important } : {}),
    ...(onlyFinished(unread) ? { finished: true as const } : {}),
    openTasks: facts.openTasks,
    ...(room ? { task: true as const, ...(members.length && members.every((member) => member.kind === 'agent') && sharedBy(stored) ? { shared: true as const, displayTitle: room.title } : {}) } : {}),
  });
}

/** Two or more agents wrote text among `lines` – the PC's rule (runtime/chat/shared-rooms.ts) over the lines this phone holds. */
function sharedBy(lines: readonly Message[]): boolean {
  return new Set(lines.filter((line) => line.kind === 'text' && line.authorKind === 'agent').map((line) => line.authorId)).size >= 2;
}

/** The person's read mark as the chat's row carries it (its members' read_id – the 'reads' unit is newer when there is one). */
function readIdOf(row: Row): string | undefined {
  const human = (Array.isArray(row.members) ? row.members as Row[] : []).find((member) => member.member_id === HUMAN_ID);
  return typeof human?.read_id === 'string' ? human.read_id : undefined;
}
