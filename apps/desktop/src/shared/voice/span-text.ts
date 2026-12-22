// One take's better words in place of its first ones (2.1.114): the plain speech service's text stands at once, the hearing
// model's (runtime/voice/retake.ts) replaces exactly that take's words when it is there – in a draft (ui/chat/composer/
// draft-takes.ts) and in a sent line of typed and spoken pieces (voice/retake.ts) alike.
// Owns: that swap of [start, end) in a text with its marks: marks outside move along, those inside go, the piece brings its
// own. Never: decides whether a take may be replaced, or touches a word outside the span.

import { cleanMarks, type DictatedSpan, type MarkedText, type TextMarks } from './marks.ts';

const upper = (letter: string) => letter !== letter.toLocaleLowerCase();

/** `words` begin as the words they replace began: a capital the draft gave the take (after a full stop) stays one. */
export function asCapital(words: string, before: string): string {
  const first = words.charAt(0);
  const big = first.toLocaleUpperCase();
  return before && upper(before.charAt(0)) && !upper(first) && big.length === first.length ? big + words.slice(1) : words;
}

/** A full stop the first words did not have, right before more words of the line, is not theirs: "Schreib an Lea. morgen" reads broken. */
const openEnd = (words: string, before: string, after: string): string =>
  (/[^.]\.$/.test(words) && !/[.!?…:]\s*$/.test(before) && /^\s*[\p{Ll}\p{N},;:–-]/u.test(after) ? words.slice(0, -1) : words);

/**
 * `text` with `piece` in place of its [span.start, span.end), and every mark where its words now are; the take's own span
 * stays one dictated span and keeps the recording it names (`span.file`, and `span.best`: whose words these are).
 */
export function putSpan(text: string, marks: TextMarks | undefined, span: DictatedSpan, piece: MarkedText): MarkedText {
  const before = text.slice(span.start, span.end);
  const words = openEnd(asCapital(piece.text, before), before, text.slice(span.end));
  const next = text.slice(0, span.start) + words + text.slice(span.end);
  const by = words.length - (span.end - span.start);
  const outside = <T extends { start: number; end: number }>(spans: readonly T[] | undefined): T[] => (spans ?? [])
    .filter((one) => one.end <= span.start || one.start >= span.end)
    .map((one) => (one.end <= span.start ? { ...one } : { ...one, start: one.start + by, end: one.end + by }));
  // a point (a stamp, a speaker) at the take's start is the take's own; one at its end belongs to what follows
  const beside = <T extends { at: number }>(points: readonly T[] | undefined): T[] => (points ?? [])
    .filter((one) => one.at < span.start || (one.at >= span.end && one.at < text.length))
    .map((one) => (one.at < span.start ? { ...one } : { ...one, at: one.at + by }));
  const own = piece.marks;
  const at = span.start;
  const result = cleanMarks(next, {
    uncertain: [...outside(marks?.uncertain), ...(own?.uncertain ?? []).map((one) => ({ ...one, start: one.start + at, end: one.end + at }))],
    dictated: [...outside(marks?.dictated), { start: at, end: at + words.length, ...(span.file ? { file: span.file } : {}), ...(span.best ? { best: true } : {}) }],
    stamps: [...beside(marks?.stamps), ...(own?.stamps ?? []).map((one) => ({ ...one, at: one.at + at }))],
    speakers: [...beside(marks?.speakers), ...(own?.speakers ?? []).map((one) => ({ ...one, at: one.at + at }))],
  });
  return result ? { text: next, marks: result } : { text: next };
}
