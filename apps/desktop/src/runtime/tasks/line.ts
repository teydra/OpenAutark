// The one task door (owner 29.11.2026: whatever a person sends as a task – typed in the Tasks page's line, said into the
// floating to-do button, said into the Android bubble – goes through ONE door that does what the Tasks page's line does
// on Enter; no second logic anywhere, so a later change of the task system reaches every input by itself): tasks.addLine.
// It runs the shared line rule (shared/model/task-line.ts: the time phrases in the person's zone, the one they picked or
// the only clock time, one to-do per non-empty line, the used phrase leaving the title; a calendar slot's time for every
// line) and makes each line exactly as tasks.quickCreate does (tasks/quick.ts quickCreate, the function – not the RPC),
// the files on the first to-do only. Line n has the clientId `${clientId}:${n}`, so a retried send answers the first
// to-dos and makes nothing twice. A line that did not stand is reported by its title in `failed`; when none stood, the
// first error is thrown (a send that failed whole is a failed call). Files with no words make one to-do (its title is the
// file's name – quickCreate).
// Einfach-Runde 29.11.2026: one task door (tasks.addLine).
// Rebuild tasks P6 (30.11.2026): "New task from this message" comes through here too (`from.message`): the message – one
// the caller reads (the owner reads every chat) – is one task, its words the line (no time phrase read from them), its
// files on it, its chat the origin; its line stands quoted as the task's first log line (tasks/thread.ts keepLine: whole,
// or only its link for a room whose people do not all read that chat), once – a retried send quotes nothing again.
// Rebuild tasks P7: every door names itself (`from`) and gets the same rule – the Android bubble 'phone' and the float bar
// 'float' as the task's origin, the chat's /todo its chat (`{ chat }`, one the caller reads); a line without one was typed.
// Who gets the task is the door's own default (quickCreate's), never a second rule here.
// Owns: the line → to-dos step, the per-line ids and what a line's source gives it. Never: finds times or splits lines
// itself (shared/model/task-line.ts), checks who may call it (the handlers do) or creates a task other than through quickCreate.

import { HUMAN_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Attachment, Message } from '../../shared/model/chat.ts';
import { ORIGINS, chatOrigin, type Origin } from '../../shared/model/origin.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { AddLineParams, AddLineResult, LineFrom } from '../../shared/model/task-center.ts';
import { lineTodosOf, type LineTodo, type PhraseChoice } from '../../shared/model/task-line.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { chatTitleFor } from '../chat/titles.ts';
import { dayZone } from '../day/clock.ts';
import { chatAccess, mayReadMessage } from '../people/access.ts';
import { quickCreate, type QuickInput } from './quick.ts';
import { keepLine, roomOf, type KeptQuote } from './thread.ts';

type Deps = Parameters<typeof quickCreate>[0];
/** The send as the service gets it: the files already resolved to stored attachments. */
export type LineInput = Omit<AddLineParams, 'attachments'> & { attachments?: Attachment[] };

/** The person's choice among the phrases of the text, as the call carries it. */
function choiceOf(input: Pick<LineInput, 'picked' | 'dropped'>): PhraseChoice {
  return { picked: input.picked?.trim().toLowerCase() || null, dropped: new Set((input.dropped ?? []).map((key) => key.trim().toLowerCase())) };
}

/** The message a line is made from (`from.message`) when `by` reads it – the owner reads every chat –, else 'not_found'. */
function quotedMessage(s: Deps, id: string, by: string): Message {
  const message = s.chats.message(id);
  const chat = message ? s.chats.get(message.conversationId) : undefined;
  if (!message || !chat || (isPersonId(by) && !mayReadMessage(s.db, by, chat, message))) {
    throw new WorkforceError('not_found', 'Message not found.', { details: { messageId: id } });
  }
  return message;
}

/** The origin of chat `id` (one `by` reads – the owner reads every chat –, else 'not_found'), named as the owner sees it. */
function fromChat(s: Deps, id: string, by: string): Origin {
  const chat = s.chats.get(id);
  if (!chat || (isPersonId(by) && !chatAccess(s.db, by, chat))) throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId: id } });
  return chatOrigin(id, chatTitleFor(s, id, HUMAN_ID));
}

/** What the line's source gives it (see the header): an origin, and for a message the message it quotes. None: typed. */
function sourceOf(s: Deps, from: LineFrom | undefined, by: string): { origin?: Origin; quote?: Message } {
  if (!from) return {};
  if (from === 'phone' || from === 'float') return { origin: { ...ORIGINS[from] } };
  if ('chat' in from) return { origin: fromChat(s, from.chat, by) };
  const quote = quotedMessage(s, from.message, by);
  return { quote, origin: chatOrigin(quote.conversationId, chatTitleFor(s, quote.conversationId, HUMAN_ID)) };
}

/** Quotes `message` in task `taskId`'s room – unless that room already holds its quote (a retried send). */
function quoteOnce(s: Deps, taskId: string, message: Message): void {
  const task = s.tasks.get(taskId);
  const room = task ? s.chats.get(roomOf(task)) : undefined;
  const kept = room ? s.chats.messages(room.id, { limit: 200 }).some((line) => (line.meta.status?.details?.quote as KeptQuote | undefined)?.messageId === message.id) : false;
  if (!kept) keepLine(s, taskId, message);
}

/** tasks.addLine: the text's to-dos now, each as quickCreate makes it (see the header). `view` shows a task as the caller sees it. */
export async function addLine(s: Deps, input: LineInput, by: string, view: (task: TaskView) => TaskView = (task) => task): Promise<AddLineResult> {
  const { origin, quote } = sourceOf(s, input.from, by);
  const found = quote ? [{ title: input.text.trim() || quote.body }] : lineTodosOf(input.text, s.clock.now(), dayZone(s), choiceOf(input), input.slotAt);
  const list: LineTodo[] = found.length ? found : [{ title: '' }]; // no words: files only (or quickCreate says what is missing)
  const files = [...(input.attachments ?? []), ...(quote?.attachments ?? [])];
  const tasks: TaskView[] = [];
  const failed: string[] = [];
  let assistantId: string | undefined;
  let first: unknown;
  for (const [index, todo] of list.entries()) {
    const line: QuickInput = {
      text: todo.title, clientId: `${input.clientId}:${index}`,
      ...(todo.at !== undefined ? { at: todo.at } : {}), ...(todo.minutes !== undefined ? { minutes: todo.minutes } : {}),
      ...(input.quest ? { quest: input.quest } : {}), ...(input.target ? { target: input.target } : {}), ...(input.private !== undefined ? { private: input.private } : {}),
      ...(index === 0 && files.length ? { attachments: files } : {}), ...(origin ? { origin } : {}),
    };
    try {
      const made = await quickCreate(s, line, by);
      if (quote) quoteOnce(s, made.task.id, quote);
      tasks.push(view(made.task));
      assistantId = made.assistantId ?? assistantId;
    } catch (error) {
      first ??= error;
      failed.push(todo.title);
    }
  }
  if (!tasks.length) throw first;
  return { tasks, ...(assistantId ? { assistantId } : {}), failed };
}
