// On this device a queued line can outlive an app update.
// Owns: keeping the old and current chat outbox formats readable. Never: delivery or UI changes.
import type { ParamsOf } from '../../shared/api/methods.ts';
import type { MessageLevel, SpeechMeta } from '../../shared/model/chat.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import type { Draft } from './composer/draft.ts';

/** A line as the outbox keeps it until a PC has it: the sent Draft, and what goes to the PC. */
export interface OutboxLine extends Draft {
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
  /** The move of this PC's ids it took last (lib/moved-ids.ts): every open window moves the kept lines, and each moves once. */
  moved?: string;
  /** Final refusal: this entry can only be handed back to the field, never delivered again. */
  refused?: string;
}

/** The entry a page before this round kept (params for the PC and a copy of the draft) – read once, then written as OutboxLine. */
export interface EarlierLine {
  id: string;
  conversationId: string;
  at: number;
  params: ParamsOf<'messages.send'>;
  draft: Pick<Draft, 'text' | 'secrets' | 'level' | 'replyTo' | 'marks'>;
  dictated?: true;
  held?: Record<string, Blob>;
}

export const valid = (value: unknown): value is OutboxLine | EarlierLine => {
  const line = value as Partial<OutboxLine & EarlierLine> | null;
  if (!line || typeof line.id !== 'string' || typeof line.conversationId !== 'string' || typeof line.at !== 'number') return false;
  return (!!line.params && !!line.draft) || (typeof line.body === 'string' && typeof line.text === 'string');
};

export function upgrade(value: OutboxLine | EarlierLine): OutboxLine {
  if (!('params' in value)) return value;
  const { params, draft } = value;
  return {
    id: value.id, conversationId: value.conversationId, at: value.at,
    text: draft.text, attachments: [...(params.attachments ?? [])], secrets: draft.secrets, level: draft.level ?? 'normal',
    ...(draft.replyTo ? { replyTo: draft.replyTo } : {}), ...(draft.marks ? { marks: draft.marks } : {}),
    body: params.body, mentions: params.mentions ?? [], as: params.silent ? 'silent' : params.priority === 'important' ? 'important' : 'normal',
    ...(params.speech ? { speech: params.speech } : {}), ...(params.marks ? { sentMarks: params.marks } : {}),
    ...(value.held ? { held: value.held } : {}),
  };
}
