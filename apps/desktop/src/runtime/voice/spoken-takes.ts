// Which recordings a person's line was spoken with, and where their words stand in it (split from retake.ts, 2.1.114): a voice
// message is one take over the whole body; a line of typed and spoken pieces has one per dictated span that names its recording.
// Owns: reading a stored line that way. Never: hears, writes or decides whether a recording is heard again (retake.ts).

import type { Message } from '../../shared/model/chat.ts';

/** One take of a person's line: its recording and where its words stand in the body. */
export interface Take { fileId: string; start: number; end: number; words: string }
export interface Spoken { body: string; whole: boolean; takes: Take[] }

/**
 * What a person spoke of this line: a voice message whole (meta.dictation, not failed, no retake), or (2.1.114) the takes of a
 * partly typed one – each dictated span that names its recording (meta.marks.dictated[].file) and does not hold the hearing
 * model's words already (`best`: the person's phone asked it). Undefined: nothing to hear.
 */
export function spokenOf(message: Message): Spoken | undefined {
  if (message.authorKind !== 'human' || message.kind !== 'text' || message.state !== 'final' || message.silent || !message.body.trim()) return undefined;
  const { body } = message;
  const audio = (fileId: string) => message.attachments.some((one) => one.fileId === fileId && /^audio\//i.test(one.mime));
  const dictation = message.meta?.dictation as { fileId?: unknown; failed?: unknown; retake?: unknown } | undefined;
  if (dictation) {
    if (typeof dictation.fileId !== 'string' || dictation.failed || dictation.retake || !audio(dictation.fileId)) return undefined;
    return { body, whole: true, takes: [{ fileId: dictation.fileId, start: 0, end: body.length, words: body }] };
  }
  const takes = (message.meta?.marks?.dictated ?? []).flatMap(({ start, end, file, best }) => (file && !best && audio(file) ? [{ fileId: file, start, end, words: body.slice(start, end) }] : []));
  return takes.length ? { body, whole: false, takes } : undefined;
}

/** What the person typed around the takes of a line: names they spelled help the hearing (never the plain service's words). */
export function typedOf(message: Message): string {
  let at = 0;
  const typed = (message.meta?.marks?.dictated ?? []).map((span) => { const piece = message.body.slice(at, span.start); at = span.end; return piece; });
  return [...typed, message.body.slice(at)].map((piece) => piece.trim()).filter(Boolean).join(' … ');
}

/** The same words, whatever letter case the draft gave the first one. */
export const sameWords = (a: string, b: string): boolean => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
