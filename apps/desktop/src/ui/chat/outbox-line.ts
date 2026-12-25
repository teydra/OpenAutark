// On this device a queued line can outlive an app update.
// Owns: the shapes a kept chat line can have, and reading the older one as the current one. Never: who wrote a line that does not
// say it (old-sends.ts), delivery or UI changes.
import type { ParamsOf } from '../../shared/api/methods.ts';
import type { MessageLevel, SpeechMeta } from '../../shared/model/chat.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import type { AttachedTake } from '../pwa/takes.ts';
import type { Draft } from './composer/draft.ts';

/** A line as the outbox keeps it until a PC has it: the sent Draft, and what goes to the PC. */
export interface OutboxLine extends Draft {
  /** The original author and chat. Required even for plain text and captures whose chips have not been relinked yet. */
  recordKey: string;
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
}

/** The shape before OutboxLine (params for the PC and a copy of the draft) – read once, then written as OutboxLine. */
export interface EarlierLine {
  recordKey: string;
  id: string;
  conversationId: string;
  at: number;
  params: ParamsOf<'messages.send'>;
  draft: Pick<Draft, 'text' | 'secrets' | 'level' | 'replyTo' | 'marks'>;
  held?: Record<string, Blob>;
}

/** A line as an earlier version wrote it: it may not say whose it is. */
export type Unnamed<T> = Omit<T, 'recordKey'> & { recordKey?: unknown };

/** A line in either shape, whether it names its author or not. */
export function isLine(value: unknown): value is Unnamed<OutboxLine> | Unnamed<EarlierLine> {
  const line = value as Partial<OutboxLine & EarlierLine> | null | undefined;
  if (typeof line?.id !== 'string' || typeof line.conversationId !== 'string' || typeof line.at !== 'number') return false;
  if (line.params && line.draft) return typeof line.params.body === 'string' && typeof line.draft.text === 'string';
  return typeof line.body === 'string' && typeof line.text === 'string' && Array.isArray(line.attachments);
}

/** One the outbox may show and send. A line that names no author is nobody's here: neither the chat nor the connection says whose words it holds. */
export const valid = (value: unknown): value is OutboxLine | EarlierLine => isLine(value) && typeof value.recordKey === 'string' && !!value.recordKey;

/** The line as the page works with it; on the disk it keeps its shape until something else of it changes. */
export function upgrade(line: OutboxLine | EarlierLine): OutboxLine {
  if (!('params' in line)) return line;
  const { params, draft } = line;
  return {
    recordKey: line.recordKey, id: line.id, conversationId: line.conversationId, at: line.at,
    text: draft.text, attachments: [...(params.attachments ?? [])], secrets: draft.secrets, level: draft.level ?? 'normal',
    ...(draft.replyTo ? { replyTo: draft.replyTo } : {}), ...(draft.marks ? { marks: draft.marks } : {}),
    body: params.body, mentions: params.mentions ?? [], as: params.silent ? 'silent' : params.priority === 'important' ? 'important' : 'normal',
    ...(params.speech ? { speech: params.speech } : {}), ...(params.marks ? { sentMarks: params.marks } : {}),
    ...(line.held ? { held: line.held } : {}),
  };
}
