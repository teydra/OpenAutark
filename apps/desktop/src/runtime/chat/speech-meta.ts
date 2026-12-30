// Speech meta of a human message: a dictated or spoken message (SendMessageInput.speech) becomes meta.via 'voice' +
// meta.speech { source, live?, cut? } – `live`: said in a live conversation or call, not dictated (such lines are never
// folded into a running turn); `cut`: the person talked over the reading with it. The source is 'endpoint' (no 0.3.x
// client sent the old 'windows'; a row from before them may still say it, and nothing reads it – Einfach-Runde 2,
// 30.11.2026). B-082: what travels beside the plain body
// (SendMessageInput.marks – dictated spans with their notes) are kept as meta.marks after cleanMarks checked them against the
// body; an edit changes the words they were made for, so it drops them (unmarked). Wish 18.12.2026 (voice messages like
// WhatsApp): `recording` names the line's file that holds what the body says; it is kept as meta.dictation, the same mark
// a recording transcribed on arrival gets (media/dictation.ts), so both look and read alike.
// 2.1.173: withDevice adds the device the line was written on, from its connection alone.
// Owns: that validation. Never: trusts more than these fields from the client, or puts marks into the body.

import { WorkforceError } from '../../shared/errors.ts';
import type { Attachment, Message, MessageMeta, SpeechMeta } from '../../shared/model/chat.ts';
import { cleanMarks, type DictatedSpan, type TextMarks } from '../../shared/voice/marks.ts';
import { cleanFrom } from '../../shared/voice/spoken-from.ts';
import type { Db } from '../db/database.ts';

const SOURCES: ReadonlyArray<SpeechMeta['source']> = ['endpoint'];

function invalid(expected: string): never {
  throw new WorkforceError('bad_request', `Invalid parameter speech: expected ${expected}.`, { details: { param: 'speech', expected } });
}

/** Validated speech meta; undefined when none was sent. Throws bad_request on a wrong shape. */
export function speechMeta(value: unknown): SpeechMeta | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) invalid('{source, live?, cut?}');
  const { source, live, cut } = value as Record<string, unknown>;
  if (typeof source !== 'string' || !SOURCES.includes(source as SpeechMeta['source'])) invalid(`source ${SOURCES.join(' | ')}`);
  const from = cleanFrom((value as { from?: unknown }).from);
  return { source: source as SpeechMeta['source'], ...(live === true ? { live: true as const } : {}), ...(cut === true ? { cut: true as const } : {}), ...(from ? { from } : {}) };
}

/** The voice message's recording as meta.dictation: only a file of this very line whose words are the body; anything else is ignored. */
function spokenIn(value: unknown, body: string, attachments: readonly Attachment[]): Partial<Pick<MessageMeta, 'dictation'>> {
  const fileId = (value as { recording?: unknown }).recording;
  return typeof fileId === 'string' && body.trim() && attachments.some((file) => file.fileId === fileId) ? { dictation: { fileId } } : {};
}

/** 2.1.114: a dictated span names its recording only when that is one of the line's own files. */
function ownRecordings(marks: TextMarks | undefined, attachments: readonly Attachment[]): TextMarks | undefined {
  if (!marks?.dictated?.some((span) => span.file)) return marks;
  const own = (span: DictatedSpan) => attachments.some((file) => file.fileId === span.file && /^audio\//i.test(file.mime));
  return { ...marks, dictated: marks.dictated.map((span) => (span.file && !own(span) ? { start: span.start, end: span.end, ...(span.notes ? { notes: span.notes } : {}) } : span)) };
}

/** Message meta with the speech applied (via 'voice'), its recording and the body's checked marks; unchanged without any. */
export function withSpeech(meta: MessageMeta, value: unknown, body = '', marks?: unknown, attachments: readonly Attachment[] = []): MessageMeta {
  const speech = speechMeta(value);
  const kept = marks === undefined || marks === null ? undefined : ownRecordings(cleanMarks(body, marks), attachments);
  return { ...meta, ...(speech ? { via: 'voice' as const, speech, ...spokenIn(value, body, attachments) } : {}), ...(kept ? { marks: kept } : {}) };
}

/**
 * 2.1.173: the meta with the device a person's line was written on – its public key, the same on every PC of the company, from
 * the devices row of the connection it came in on (`readOn`). A device a caller names itself is dropped, never believed.
 */
export function withDevice(db: Pick<Db, 'get'>, meta: MessageMeta, readOn: string | undefined): MessageMeta {
  const device = readOn ? db.get<{ public_key: string | null }>('SELECT public_key FROM devices WHERE id = ?', [readOn])?.public_key : undefined;
  if (!device && meta.device === undefined) return meta;
  const { device: _given, ...rest } = meta;
  return device ? { ...rest, device } : rest;
}

/** The message without its marks when `body` replaces its words (messages.edit). */
export function unmarked(message: Message, body: string): Message {
  if (body === message.body || !message.meta?.marks) return message;
  const { marks: _marks, ...meta } = message.meta;
  return { ...message, meta };
}
