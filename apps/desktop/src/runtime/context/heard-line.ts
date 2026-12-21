// 2.1.84 (owner 21.12.2026, 1.1.2 #359): a person's line as a model that hears its recordings reads it. Not the plain speech
// service's long text – the model gets the sound itself (context/voice-input.ts) – but each recording's first and last words,
// the same start and end the person sees, around "[recording N, 1:41, audio attached]"; text typed between the takes stays
// as typed. A voice message is one take; a partly typed line maps its dictated spans (meta.marks.dictated) to its recordings
// in order, only when both counts agree. A model that cannot hear reads the hearing model's marked text instead
// (voice/retake.ts), so this applies only to the turn's audio (render.ts, delta.ts `hears`).
// Owns: that line. Never: decides which recordings go along (delta.ts) or neutralizes (render.ts does).

import type { Attachment, Message } from '../../shared/model/chat.ts';
import { durationClock } from '../../shared/text/media-ref.ts';

/** How many words of a recording's plain text a model that hears it reads at each end. */
export const HEARD_EDGE_WORDS = 6;

/** One recording's words: its first and last words (at most a third each) around `[recording N, m:ss, audio attached]`. */
function heardPiece(text: string, n: number | undefined, durationMs: number | undefined): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const edge = Math.min(HEARD_EDGE_WORDS, Math.floor(words.length / 3));
  const marker = `[recording ${n}${durationMs ? `, ${durationClock(Math.round(durationMs / 1000) * 1000)}` : ''}, audio attached]`;
  return edge ? `${words.slice(0, edge).join(' ')} … ${marker} … ${words.slice(-edge).join(' ')}` : marker;
}

/**
 * The line of `message` for a model that hears the recordings in `heard` (fileId → N); `whole`: the line is one voice
 * message (render.ts spokenWhole); `duration`: a file's stored length when the attachment has none. Undefined: the line reads
 * as usual (none of its recordings goes along, or its dictated spans and recordings do not match).
 */
export function heardBody(heard: ReadonlyMap<string, number>, message: Message, whole: boolean, duration: (fileId: string) => number | undefined): string | undefined {
  if (!heard.size || message.authorKind !== 'human' || message.kind !== 'text' || !message.body.trim()) return undefined;
  const audio = message.attachments.filter((file) => heard.has(file.fileId));
  if (!audio.length) return undefined;
  const dictation = message.meta?.dictation as { fileId?: unknown } | undefined;
  const take = whole && typeof dictation?.fileId === 'string' ? audio.find((file) => file.fileId === dictation.fileId) : undefined;
  const spans = take ? [{ start: 0, end: message.body.length }] : [...(message.meta?.marks?.dictated ?? [])].sort((a, b) => a.start - b.start);
  const files: Attachment[] = take ? [take] : audio;
  if (!spans.length || spans.length !== files.length) return undefined;
  let text = '';
  let at = 0;
  spans.forEach((span, index) => {
    const file = files[index];
    text += message.body.slice(at, span.start) + heardPiece(message.body.slice(span.start, span.end), heard.get(file.fileId), file.durationMs ?? duration(file.fileId));
    at = span.end;
  });
  return (text + message.body.slice(at)).trim();
}
