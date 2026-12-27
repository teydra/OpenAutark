// The unsent lines in their chats' lists. A line on its way is an ordinary Message with state 'sending' until the PC's row with
// the same id replaces it. One still being transcribed shows from memory only (meta.pending 'transcribing') until it is sent.
// Owns: the place and the look of those lines. Never: keeps, sends or gives back a line (pending-sends.ts), or renders (MessageItem.tsx).
import type { Attachment, Message, MessageLevel, SpeechMeta } from '../../shared/model/chat.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { resolveChat, type ChatTarget } from '../lib/chat-target.ts';
import { localAuthor } from '../lib/draft-author.ts';
import { ownAttachments } from './composer/draft-fields.ts';
import { dropMessage, isSending, messages, putMessage } from '../lib/store.ts';
import { draftTarget } from './composer/draft.ts';
import { recordKey, recordKeyFor } from './composer/record-take.ts';
import { lineKey, type BoundLine } from './outbox-line.ts';

/** What a line on its way says about itself: 'transcribing' (a take is still being heard), 'waiting' (the last try got no answer). */
type Pending = 'transcribing' | 'waiting';

/** The words heard so far of lines still being transcribed (memory only; composer/dictation preview). */
const transcribing = new Map<string, Showing & { preview?: () => string }>();

/** One proof for both showing and sending: the original author, picks, recordings and a unique address for that chat. */
export function targetHere(line: Pick<Showing, 'chatRef' | 'recordKey' | 'attachments'>): ChatTarget | undefined {
  const target = resolveChat(line.chatRef);
  return target && line.recordKey === recordKeyFor(localAuthor(), target.chatRef) && !!line.recordKey
    && ownAttachments(line.attachments, target.chatRef) ? target : undefined;
}

/** Never use a number left by a previous try. */
export function here(line: Showing): boolean {
  return targetHere(line)?.conversationId === line.conversationId;
}

/** The words a line on its way shows: while transcribing, the typed text and the take's words heard so far. */
export function sendingText(message: Pick<Message, 'id' | 'body' | 'meta'>): string {
  const key = message.meta.pendingKey;
  const line = typeof key === 'string' && transcribing.get(lineKey({ recordKey: key, id: message.id }));
  const preview = line && here(line) ? line.preview?.() : undefined;
  return [message.body, preview].filter(Boolean).join(' ');
}

/** What a Pending line is, from its message (Receipt's words). */
export const pendingOf = (message: Pick<Message, 'meta'>): Pending | undefined => message.meta.pending as Pending | undefined;

interface Showing extends Pick<BoundLine, 'chatRef' | 'recordKey'> {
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

/** Puts the line into its chat's list as sending (replacing its earlier showing: its clock is kept). */
export function show(line: Showing, pending?: Pending): void {
  if (!here(line)) return;
  if (pending !== 'transcribing') transcribing.delete(lineKey(line));
  const before = inList(line.conversationId, line.id);
  if (before && (!isSending(before) || before.meta.pendingKey !== line.recordKey)) return; // a PC's row is there already: it is never made a sending line again
  const recording = line.speech?.recording; // a voice message looks like one from the start (as the PC will store it)
  const dictated = line.sentMarks?.dictated?.filter((span) => span.file); // and a take's recording is no file to look at (message-rows.ts takesOf)
  putMessage({
    id: line.id, conversationId: line.conversationId, seq: 0, authorId: 'human', authorKind: 'human', kind: 'text',
    body: line.body, attachments: [...line.attachments], mentions: [...(line.mentions ?? [])],
    priority: line.as === 'important' ? 'important' : 'normal', ...(line.replyTo ? { replyTo: line.replyTo } : {}),
    state: 'sending', silent: line.as === 'silent', meta: { chatRef: line.chatRef, pendingKey: line.recordKey, ...(recording ? { dictation: { fileId: recording } } : {}), ...(dictated?.length ? { marks: { dictated } } : {}), ...(pending ? { pending } : {}) }, createdAt: before?.createdAt ?? line.at,
  }, true, false);
}

/** The line leaves its chat's list (a refusal, a cancelled transcribing, another person here) – only while it is still a line on its way. */
export function removePending(conversationId: string, id: string, key = recordKey(conversationId)): void {
  if (!key) return;
  transcribing.delete(lineKey({ recordKey: key, id }));
  const message = inList(conversationId, id);
  if (message && isSending(message) && message.meta.pendingKey === key) dropMessage(conversationId, id);
}

/** A line still being transcribed shows from memory only, until its words are there and it is sent (composer/Composer.tsx). */
export interface PendingSend {
  id: string;
  conversationId: string;
  body: string;
  attachments: readonly Attachment[];
  preview?: () => string;
  chatRef?: string;
  recordKey?: string;
}

export function addPending(line: PendingSend): void {
  const key = recordKey(line.conversationId);
  const target = draftTarget(line.conversationId);
  if (!key || !target || (line.chatRef !== undefined && line.chatRef !== target.chatRef) || (line.recordKey !== undefined && line.recordKey !== key)) return;
  const entry = { ...line, ...target, recordKey: key, at: Date.now() };
  if (!here(entry)) return;
  transcribing.set(lineKey(entry), entry);
  show(entry, 'transcribing');
}

/** Another person is here: what the one before still dictates leaves the lists. */
export function hideOthersTranscribing(): void {
  for (const line of [...transcribing.values()]) if (!here(line)) removePending(line.conversationId, line.id, line.recordKey);
}

/** Is this line still only being transcribed (nothing went out)? */
export function isTranscribing(conversationId: string, id: string): boolean {
  const message = inList(conversationId, id);
  return !!message && isSending(message) && message.meta.pendingKey === recordKey(conversationId) && pendingOf(message) === 'transcribing';
}

/** The line's showing changes (waiting, or sending again) – only while it is still a line on its way. */
export function mark(line: Showing, pending?: Pending): void {
  const target = targetHere(line);
  if (!target) return;
  const message = inList(target.conversationId, line.id);
  if (!message || !isSending(message) || message.meta.pendingKey !== line.recordKey || pendingOf(message) === pending) return;
  const { pending: _was, ...meta } = message.meta;
  putMessage({ ...message, meta: pending ? { ...meta, pending } : meta }, false, false);
}
