// A line retained for delivery keeps its identity independently of its chat's current number.
// Owns: the v2 storage shape and key. Never: reads the number-only 'chat:' rows (earlier-unsent.ts).
import type { Conversation, MessageLevel, SpeechMeta } from '../../shared/model/chat.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import type { AttachedTake } from '../pwa/takes.ts';
import type { Draft } from './composer/draft.ts';

/** A line as the outbox keeps it until a PC has it: the sent Draft, and what goes to the PC. */
export interface OutboxLine extends Draft {
  /** The original author and chat. Required even for plain text and captures whose chips have not been relinked yet. */
  recordKey: string;
  /** Only legacy lines lack this. A new line is never shown or sent without it. */
  chatRef?: string;
  /** The audience at Send. Absent for an ordinary chat and for lines queued before sharing. */
  roomPublished?: string;
  /** Browser-only proof of which attached captures the acknowledged message releases. */
  recordings?: AttachedTake[];
  /** The message's id, made by this page (messages.send `clientId`). */
  id: string;
  conversationId: string;
  /** When it was sent (the outbox's order). */
  at: number;
  /** The text that goes out: the draft's, or a level command's, trimmed. */
  body: string;
  mentions: string[];
  /** The level it goes out at (the draft's own `level` is what a refusal gives back). */
  as: MessageLevel;
  /** Set when it was dictated. */
  speech?: SpeechMeta;
  /** The hidden marks that fit `body` (the draft's `marks` fit its `text`). */
  sentMarks?: TextMarks;
  /** The held chips' audio by chip fileId, and that of the draft's takes (composer/draft-takes.ts). */
  held?: Record<string, Blob>;
  /** The draft saves this line took over (composer/draft.ts savedRevisions): left behind by a page that ended, they are no draft. */
  draftRevisions?: string[];
  /** Final refusal, even if its author left before the answer: this entry can only be handed back to the field, never delivered again. */
  refused?: string;
  /** The audience or driver changed. Even returning the refusal to the draft needs an explicit choice. */
  review?: true;
  /** It waited under an older version, which kept no author with it (earlier-unsent.ts). */
  earlier?: true;
}

export type BoundLine = OutboxLine & { chatRef: string };

/** Bound to both the chat and the address on screen. Copy at Send only; at delivery compare, never replace. */
export function audienceOf(line: BoundLine, chats: readonly Pick<Conversation, 'id' | 'chatRef' | 'settings'>[]): string | undefined {
  return chats.find(chat => chat.id === line.conversationId && chat.chatRef === line.chatRef)?.settings?.roomPublished;
}

/** Separate even two authors' copies of a message id. The record key already includes the chat reference. */
export const lineKey = (line: Pick<OutboxLine, 'recordKey' | 'id'>): string => line.recordKey + ':' + line.id;

export function valid(value: unknown): value is BoundLine {
  const line = value as Partial<OutboxLine> | null;
  return !!line && typeof line.id === 'string' && !!line.id && typeof line.conversationId === 'string' && typeof line.at === 'number'
    && (line.review === undefined || (line.review === true && typeof line.refused === 'string' && !!line.refused))
    && typeof line.chatRef === 'string' && !!line.chatRef && typeof line.recordKey === 'string' && !!line.recordKey
    && typeof line.body === 'string' && typeof line.text === 'string' && Array.isArray(line.attachments);
}
