// What follows the person's answer to a to-do or ask block (tasks/human.ts answer, tasks/decline.ts) – a click is the
// person's own line:
// - in a chat: ONE message of the person (kind 'answer', idempotent per client id or block key), its body the answer
//   text (shared/blocks/answer-text.ts), a reply to the asking message with the answer's files (tasks/answer-files.ts);
//   meta.answer keeps block key, to-do and summary. The first answer wakes the author agent as a typed line (reason
//   'message', on the chat or on the open task the to-do is a step of – tasks/thread.ts taskInRoom); a running turn
//   there takes it in at its next step (dispatcher.steer).
// - a chat-free to-do: no message; the author is woken with reason 'answer' on its task, the line and file paths as note.
// Only a real, active agent is woken. Also the evidence a completed to-do keeps (its files, else the summary).
// Owns: the line, the wake and the evidence. Never: changes the task (the caller does).

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { saidTitle } from '../../shared/text/plugin-label.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Task, TaskResult } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { goOn } from '../agents/team-rest.ts';
import { markAddressed } from '../chat/addressed.ts';
import { chatWakeKey } from '../chat/delivery-route.ts';
import { FILE_ID } from '../files/references.ts';
import { answerLines, type AnswerFile } from './answer-files.ts';
import { taskInRoom } from './thread.ts';

export type ReceiptDeps = Pick<RuntimeServices, 'chats' | 'wakes'> & Partial<Pick<RuntimeServices, 'org' | 'dispatcher' | 'log' | 'db' | 'clock' | 'tasks'>>;

export interface AnswerPost {
  /** The to-do's (or the asking message's) chat; absent for a chat-free to-do. */
  conversationId?: string;
  /** The person's line (shared/blocks/answer-text.ts): the message body, and the note of a chat-free wake. */
  text: string;
  /** Its one-line form: meta.answer.summary (the block's receipt). */
  summary: string;
  /** What the block asked (its question or title): the agent reads its line as the answer to that (two asks in one message). */
  question?: string;
  /** HUMAN_ID, or the agent that answered on the person's behalf. */
  by: string;
  /** The message that asked (the ask block's or the to-do's anchor). */
  message?: Message;
  task?: Task;
  blockKey: string;
  /** Receipt key: the block key, or `<key>@<n>` for the n-th Done of a repeating to-do. */
  receiptKey: string;
  clientId?: string;
  /** The devices row the person answered on (chat send's readOn). */
  readOn?: string;
  files?: readonly AnswerFile[];
  /** Wake the author (false: a repeating to-do's later Done). */
  wake: boolean;
}

/** The agent that asked: the asking message's author, else the to-do's creator (never the person, the host or a plugin, which reads the answer on its task). */
export function authorOf(message: Message | undefined, task: Task | undefined): string | undefined {
  if (message?.authorKind === 'agent') return message.authorId;
  return task && task.createdBy !== HUMAN_ID && task.createdBy !== SYSTEM_ID && !isPluginAuthor(task.createdBy) ? task.createdBy : undefined;
}

/**
 * The agent that put this to-do to a person: who made it, or who handed it over with a line of their own in its room
 * (human.ts postAsk). Undefined for the person's own to-do and the app's. 22.12.2026 (2.1.103): with or without a widget –
 * the person's "Done" on it is their line in the chat, like every other answer.
 */
export function askerOf(s: { chats: Pick<ReceiptDeps['chats'], 'message'> }, task: Task): string | undefined {
  if (task.assigneeKind !== 'human') return undefined;
  const line = task.messageId ? s.chats.message(task.messageId) : undefined;
  const who = line && line.taskId === task.id ? authorOf(line, task) : task.createdBy;
  return !who || who === SYSTEM_ID || isHumanActor(who) || isPluginAuthor(who) ? undefined : who;
}

/** Posts the person's line and wakes the author (see the header). */
export function postAnswer(s: ReceiptDeps, post: AnswerPost): void {
  const human = isHumanActor(post.by); // F-52: a person's answer is theirs (never the owner's)
  let chat = post.conversationId;
  let line: Message | undefined;
  // Review fix: a line that cannot be posted (the person left that chat, the chat is gone) still reaches the asking agent
  // – as a chat-free answer with the line as its note, not as silence.
  if (chat) try { line = s.chats.send({
    conversationId: chat, body: post.text, kind: 'answer', authorId: post.by, authorKind: human ? 'human' : post.by === SYSTEM_ID ? 'system' : 'agent', // system: a deadline's answer
    replyTo: post.message?.id, taskId: post.task?.id,
    clientId: post.clientId ? `ans:${post.clientId}` : `ans:${post.receiptKey}`, ...(human && post.readOn ? { readOn: post.readOn } : {}),
    meta: { answer: { blockKey: post.receiptKey, taskId: post.task?.id, summary: post.summary, ...(post.question ? { question: excerpt(post.question, 160) } : {}) } },
    ...(post.files?.length ? { attachments: post.files.map((file) => file.attachment) } : {}),
  }); } catch { chat = undefined; }
  const author = authorOf(post.message, post.task);
  if (!post.wake || !author) return;
  const agent = s.org ? s.org.get(author) : undefined;
  if (s.org && (agent === undefined || agent.archivedAt !== undefined)) return;
  if (human && s.clock) goOn({ clock: s.clock, org: s.org, log: s.log }, [author]); // 3.1.65: an answer is asking it to go on, like a typed line
  // The ask is a part of a task (one log, P4): the asker is woken on its own task there – its own part when it owns the
  // top task's part, not the top task – else on the top task, as before.
  const top = post.task?.parentId;
  const parent = top && s.tasks ? taskInRoom({ tasks: s.tasks }, top, author) ?? top : top;
  if (!chat) {
    const about = post.task?.title ?? post.question;
    const title = about ? ` ${saidTitle(post.task?.createdBy, about, 120)}` : '';
    s.wakes.wake({
      agentId: author, reason: 'answer', taskId: parent ?? post.task?.id,
      note: `Reply to my to-do${title}:\n${answerLines(post.text, post.files)}`, coalesceKey: `answer:${post.blockKey}`,
    });
    return;
  }
  // As for a line the person typed: the chat's wake, or the open task the to-do is a step of (its own wake merges in).
  if (line) markAddressed(s, line, [author]); // the answer is the asking agent's own (privacy fix 15.11.2026, chat/addressed.ts)
  s.wakes.wake({ agentId: author, reason: 'message', conversationId: chat, ...(parent ? { taskId: parent } : {}), coalesceKey: parent ? `task:${parent}` : chatWakeKey(chat) });
  if (human && typeof s.dispatcher?.steer === 'function') {
    s.dispatcher.steer(author, chat).catch((error: unknown) => s.log?.warn('answer fold failed', { agentId: author, error: String(error) }));
  }
}

/**
 * Evidence of an answered to-do: its stored files (by name); else file names or paths the answer
 * gives as text (never an unknown file id); else a note with the summary.
 */
export function evidenceFor(summary: string, files: readonly AnswerFile[], answer?: unknown): TaskResult['evidence'] {
  if (files.length) return files.map((file) => ({ kind: 'file' as const, label: file.attachment.name, ref: file.attachment.fileId }));
  const a = (answer && typeof answer === 'object' ? answer : {}) as Record<string, unknown>;
  const refs = [a.file, ...(Array.isArray(a.files) ? a.files : [])]
    .filter((ref): ref is string => typeof ref === 'string' && Boolean(ref.trim()) && !FILE_ID.test(ref));
  if (refs.length) return refs.map((ref) => ({ kind: 'file' as const, label: ref.split(/[\\/]/).pop() || ref, ref }));
  return [{ kind: 'note', label: summary }];
}
