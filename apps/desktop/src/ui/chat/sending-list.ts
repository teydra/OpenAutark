// The unsent lines in their chats' lists. A line on its way is an ordinary Message with state 'sending' until the PC's row with
// the same id replaces it. One still being transcribed shows from memory only (meta.pending 'transcribing') until it is sent.
// Owns: the place and the look of those lines. Never: keeps, sends or gives back a line (pending-sends.ts), or renders (MessageItem.tsx).
import type { Attachment, Message, MessageLevel, SpeechMeta } from '../../shared/model/chat.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { dropMessage, isSending, messages, putMessage } from '../lib/store.ts';
import { recordKey } from './composer/record-take.ts';

/** What a line on its way says about itself: 'transcribing' (a take is still being heard), 'waiting' (the last try got no answer). */
type Pending = 'transcribing' | 'waiting';

/** The words heard so far of lines still being transcribed (memory only; composer/dictation preview). */
const heard = new Map<string, () => string>();
const transcribing = new Map<string, { conversationId: string; recordKey: string }>();

/** Is the line of whoever uses this page now? Nobody known: no line is. */
export function writtenHere(line: { conversationId: string; recordKey: string }): boolean {
  return !!line.recordKey && line.recordKey === recordKey(line.conversationId);
}

/** The words a line on its way shows: while transcribing, the typed text and the take's words heard so far. */
export function sendingText(message: Pick<Message, 'id' | 'body'>): string {
  return [message.body, heard.get(message.id)?.()].filter(Boolean).join(' ');
}

/** What a Pending line is, from its message (Receipt's words). */
export const pendingOf = (message: Pick<Message, 'meta'>): Pending | undefined => message.meta.pending as Pending | undefined;

interface Showing {
  id: string;
  conversationId: string;
  body: string;
  attachments: readonly Attachment[];
  at: number;
  mentions?: readonly string[];
  replyTo?: string;
  as?: MessageLevel;
  speech?: SpeechMeta;
  sentMarks?: TextMarks;
}

export const inList = (conversationId: string, id: string): Message | undefined => messages.get(conversationId)?.peek().find((message) => message.id === id);

/** Its words are the body now, or it is gone. */
function heardAll(id: string): void {
  transcribing.delete(id);
  heard.delete(id);
}

/** Puts the line into its chat's list as sending (replacing its earlier showing: its clock is kept). */
export function show(line: Showing, pending?: Pending): void {
  if (pending !== 'transcribing') heardAll(line.id);
  const before = inList(line.conversationId, line.id);
  if (before && !isSending(before)) return; // a PC's row is there already: it is never made a sending line again
  const recording = line.speech?.recording; // a voice message looks like one from the start (as the PC will store it)
  const dictated = line.sentMarks?.dictated?.filter((span) => span.file); // and a take's recording is no file to look at (message-rows.ts takesOf)
  putMessage({
    id: line.id, conversationId: line.conversationId, seq: 0, authorId: 'human', authorKind: 'human', kind: 'text',
    body: line.body, attachments: [...line.attachments], mentions: [...(line.mentions ?? [])],
    priority: line.as === 'important' ? 'important' : 'normal', ...(line.replyTo ? { replyTo: line.replyTo } : {}),
    state: 'sending', silent: line.as === 'silent', meta: { ...(recording ? { dictation: { fileId: recording } } : {}), ...(dictated?.length ? { marks: { dictated } } : {}), ...(pending ? { pending } : {}) }, createdAt: before?.createdAt ?? line.at,
  }, true, false);
}

/** The line leaves its chat's list (a refusal, a cancelled transcribing, another person here) – only while it is still a line on its way. */
export function removePending(conversationId: string, id: string): void {
  heardAll(id);
  const message = inList(conversationId, id);
  if (message && isSending(message)) dropMessage(conversationId, id);
}

/** A line still being transcribed shows from memory only, until its words are there and it is sent (composer/Composer.tsx). */
export interface PendingSend {
  id: string;
  conversationId: string;
  body: string;
  attachments: readonly Attachment[];
  preview?: () => string;
}

export function addPending(line: PendingSend): void {
  const key = recordKey(line.conversationId);
  if (!key) return;
  transcribing.set(line.id, { conversationId: line.conversationId, recordKey: key });
  if (line.preview) heard.set(line.id, line.preview);
  show({ ...line, at: Date.now() }, 'transcribing');
}

/** Another person is here: what the one before still dictates leaves the lists. */
export function hideOthersTranscribing(): void {
  for (const [id, line] of [...transcribing]) if (!writtenHere(line)) removePending(line.conversationId, id);
}

/** Is this line still only being transcribed (nothing went out)? */
export function isTranscribing(conversationId: string, id: string): boolean {
  const message = inList(conversationId, id);
  return !!message && isSending(message) && pendingOf(message) === 'transcribing';
}

/** The line's showing changes (waiting, or sending again) – only while it is still a line on its way. */
export function mark(line: { id: string; conversationId: string }, pending?: Pending): void {
  const message = inList(line.conversationId, line.id);
  if (!message || !isSending(message) || pendingOf(message) === pending) return;
  const { pending: _was, ...meta } = message.meta;
  putMessage({ ...message, meta: pending ? { ...meta, pending } : meta }, false, false);
}
