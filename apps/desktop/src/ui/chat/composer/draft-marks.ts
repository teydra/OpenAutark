// What a draft knows beside its text (shared/voice/marks.ts TextMarks): which parts were spoken, with the hearing model's notes,
// and who speaks where. A take goes in at its target (insertMarked); every other edit moves the spans along (shiftMarks, the
// prefix/suffix diff of dictation-insert.ts); the send takes what lies in the sent text (marksFor).
// A note about a word quotes it: the person changed that word, and the note goes with it (notesAfter). Nothing of it shows.
// 2.1.114: a dictated span names its take (`file`, draft-takes.ts) as long as its words are as they were heard; any edit
// inside it takes the name away, so neither better words nor the recording can speak against what the person corrected.
// Owns: these pure span rules. Never: reads the DOM or the draft store (draft.ts, Composer.tsx, voice.ts do).

import { someMarks, type DictatedSpan, type Speaker, type TextMarks } from '../../../shared/voice/marks.ts';
import { notesAfter } from '../../../shared/voice/notes.ts';
import { diff, insertDictation, type DictationTarget } from './dictation-insert.ts';

const MAX_SLIDE = 64;

/** A span's words with the character on each side: a word typed on beyond the span is another word. */
const around = (text: string, span: { start: number; end: number }) => text.slice(Math.max(0, span.start - 1), span.end + 1);

/** `span` of `before` as it now stands in `after`, with the notes that still hold there. */
function moved(before: string, span: DictatedSpan, after: string, now: DictatedSpan): DictatedSpan {
  const { notes: _old, ...rest } = now;
  const notes = notesAfter(span.notes, around(before, span), around(after, now));
  return { ...rest, ...(notes.length ? { notes } : {}) };
}

/** Undefined when nothing is left, so a draft without marks carries none. */
function tidy(dictated: DictatedSpan[], speakers: Speaker[]): TextMarks | undefined {
  dictated.sort((a, b) => a.start - b.start);
  speakers.sort((a, b) => a.at - b.at);
  const joined: DictatedSpan[] = [];
  for (const span of dictated.filter((one) => one.end > one.start)) {
    const last = joined[joined.length - 1];
    if (last && span.start <= last.end && last.file === span.file) {
      last.end = Math.max(last.end, span.end);
      if (span.notes) last.notes = [...new Set([...(last.notes ?? []), ...span.notes])];
    } else joined.push({ ...span }); // two takes that touch stay two
  }
  return someMarks({ dictated: joined, speakers });
}

/** The marks after `before[from, to)` became `after[from, to + delta)`: a dictated span around the edit loses the edited part. */
function edit(before: string, after: string, marks: TextMarks, from: number, to: number): TextMarks | undefined {
  const delta = after.length - before.length;
  const dictated = (marks.dictated ?? []).flatMap((span): DictatedSpan[] => {
    const own = span.end <= from ? [span]
      : span.start >= to ? [{ ...span, start: span.start + delta, end: span.end + delta }]
      : [{ start: span.start, end: from }, { start: to + delta, end: span.end + delta }].filter((part) => part.end > part.start);
    return own.map((now) => moved(before, span, after, now));
  });
  const speakers = (marks.speakers ?? []).flatMap((one) => (one.at >= to ? [{ ...one, at: one.at + delta }] : one.at <= from ? [one] : []));
  return tidy(dictated, speakers);
}

/** Notes kept count most; then a dictated part left whole beats one cut in two. */
const kept = (marks: TextMarks | undefined) => new Set(marks?.dictated?.flatMap((span) => span.notes ?? [])).size * 1000 - (marks?.dictated?.length ?? 0);

/**
 * The marks of `before` moved to `after` (one edit, found by the prefix/suffix diff). A pure insertion or deletion
 * next to equal letters fits in several places ("offer| today" + " t"); the place that keeps the most whole wins, so
 * typing beside a take never cuts it by chance.
 */
export function shiftMarks(before: string, after: string, marks?: TextMarks): TextMarks | undefined {
  if (!marks || before === after) return marks;
  if (!after) return undefined;
  const { prefix, suffix } = diff(before, after);
  const to = before.length - suffix;
  let best = edit(before, after, marks, prefix, to);
  const pure = prefix === to || prefix === after.length - suffix;
  if (!pure) return best;
  const n = Math.abs(after.length - before.length);
  const grows = after.length > before.length;
  for (let p = prefix; p > 0 && prefix - p < MAX_SLIDE; p--) {
    const same = grows ? before[p - 1] === after[p - 1 + n] : before[p - 1 + n] === after[p - 1];
    if (!same) break;
    const slid = edit(before, after, marks, p - 1, grows ? p - 1 : p - 1 + n);
    if (kept(slid) > kept(best)) best = slid;
  }
  return best;
}

/**
 * A take's words put into the draft at `target` (dictation-insert.ts: spacing, capital letter; no target or not focused:
 * appended). They get a dictated span, so typed and spoken parts stay apart through later edits; it names its recording
 * (`file`, draft-takes.ts) when there is one.
 */
export function insertMarked(text: string, marks: TextMarks | undefined, target: DictationTarget | null, said: string, file?: string): { text: string; marks?: TextMarks; caret: number } {
  const append = !target || !target.focused;
  const start = append ? text.length : Math.max(0, Math.min(target.start, text.length));
  const end = append ? text.length : Math.max(start, Math.min(target.end, text.length));
  const inserted = insertDictation(text, target, said);
  if (!inserted.dictated) return { text, ...(marks ? { marks } : {}), caret: inserted.caret };
  const from = Math.min(start, inserted.offset); // a space before closing punctuation may have gone
  const base = edit(text, inserted.text, marks ?? {}, from, end);
  const spoken: DictatedSpan = { start: inserted.offset, end: inserted.offset + inserted.dictated.length, ...(file ? { file } : {}) };
  const result = tidy([...(base?.dictated ?? []), spoken], base?.speakers ?? []);
  return { text: inserted.text, ...(result ? { marks: result } : {}), caret: inserted.caret };
}

/**
 * The marks for a sent `body` (the draft's text trimmed, or a level command's text): the spans inside it, moved to
 * its start. One dictated span that holds every word of it goes – the message is marked as spoken anyway –, unless it names
 * its recording or holds notes; two takes with nothing typed between keep theirs, so the agent sees where the recording
 * stopped and went on.
 */
export function marksFor(text: string, marks: TextMarks | undefined, body: string): TextMarks | undefined {
  if (!marks || !body) return undefined;
  const tail = text.trimEnd().length - body.length; // the body ends the text ("/important t": the "t" of the arg, not of "important")
  const at = tail >= 0 && text.startsWith(body, tail) ? tail : text.indexOf(body);
  if (at < 0) return undefined;
  const stop = at + body.length;
  const dictated = (marks.dictated ?? []).filter((span) => span.end > at && span.start < stop).map((span) => {
    const { file, ...rest } = span;
    return moved(text, span, body, {
      ...rest, start: Math.max(span.start, at) - at, end: Math.min(span.end, stop) - at,
      ...(file && span.start >= at && span.end <= stop ? { file } : {}), // a take cut by the send is not what its recording says
    });
  });
  const speakers = (marks.speakers ?? []).filter((one) => one.at >= at && one.at <= stop).map((one) => ({ ...one, at: one.at - at }));
  const tidied = tidy(dictated, speakers);
  const [only, second] = tidied?.dictated ?? [];
  if (only && !second && !only.file && !only.notes && !(body.slice(0, only.start) + body.slice(only.end)).trim()) return someMarks({ speakers });
  return tidied;
}

/** The marks of two texts joined: `second`'s move on by `offset` (where its text now starts); both sides keep theirs. */
export function joinMarks(first: TextMarks | undefined, second: TextMarks | undefined, offset: number): TextMarks | undefined {
  return tidy(
    [...(first?.dictated ?? []), ...(second?.dictated ?? []).map((span) => ({ ...span, start: span.start + offset, end: span.end + offset }))],
    [...(first?.speakers ?? []), ...(second?.speakers ?? []).map((one) => ({ ...one, at: one.at + offset }))],
  );
}
