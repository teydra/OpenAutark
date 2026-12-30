// B-082 – what a draft knows beside its text (ui/chat/composer/draft-marks.ts): a take goes in at its target, edits
// elsewhere move it, an edit that touches a word ends the note about it (also typed onto it as one word), a dictated part
// loses only the edited piece, typing right before a dictated part moves it along, and the send takes only the spans inside
// the sent text.
// Owns: these assertions only. Never: a DOM or the draft store.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TextMarks } from '../../../src/shared/voice/marks.ts';
import { insertMarked, joinMarks, marksFor, shiftMarks } from '../../../src/ui/chat/composer/draft-marks.ts';

const at = (start: number, end = start) => ({ start, end, focused: true });
const doubt = (word: string) => `"${word}" 55 %, maybe "Kotex"`;
/** `part` of `text` (all of it without one) as spoken, with a note about each of `unsure`. */
const heard = (text: string, unsure: string[], part = text): TextMarks => ({ dictated: [{ start: text.indexOf(part), end: text.indexOf(part) + part.length, notes: unsure.map(doubt) }] });
/** The words the notes still beside the text are about. */
const words = (marks: TextMarks | undefined) => (marks?.dictated ?? []).flatMap((span) => (span.notes ?? []).map((note) => note.split('"')[1]));
const spoken = (text: string, marks: TextMarks | undefined) => (marks?.dictated ?? []).map((span) => text.slice(span.start, span.end));

test('insertMarked: a take into an empty draft is one dictated span (leading space and capital letter included)', () => {
  const out = insertMarked('', undefined, null, ' codex works here');
  assert.equal(out.text, 'Codex works here');
  assert.deepEqual(spoken(out.text, out.marks), ['Codex works here']);
  assert.equal(out.caret, out.text.length);
});

test('insertMarked: into typed text at the caret – the old spans move, the new take gets a dictated span', () => {
  const text = 'Send Codex the plan';
  const marks = heard(text, ['plan'], 'the plan');
  const out = insertMarked(text, marks, at(10), 'today maybe');
  assert.equal(out.text, 'Send Codex today maybe the plan');
  assert.deepEqual(words(out.marks), ['plan']);
  assert.deepEqual(spoken(out.text, out.marks), ['today maybe', 'the plan']);
  assert.equal(out.caret, 'Send Codex today maybe'.length);
});

test('insertMarked: over a selection the note about the replaced word goes; appended when the field was not focused', () => {
  const text = 'call Kodex now';
  const marks = heard(text, ['Kodex']);
  const replaced = insertMarked(text, marks, at(5, 10), 'Codex');
  assert.equal(replaced.text, 'call Codex now');
  assert.deepEqual(words(replaced.marks), [], 'the selected word is gone');
  const appended = insertMarked(text, marks, { start: 0, end: 0, focused: false }, 'please');
  assert.equal(appended.text, 'call Kodex now please');
  assert.deepEqual(words(appended.marks), ['Kodex']);
  assert.deepEqual(insertMarked(text, marks, at(3), '  '), { text, marks, caret: 3 }, 'no words: nothing changes');
});

test('shiftMarks: edits before and after move or keep a span; an edit inside or glued to it drops it', () => {
  const text = 'the Kodex app';
  const marks = heard(text, ['Kodex']);
  const before = shiftMarks(text, 'see the Kodex app', marks);
  assert.deepEqual(words(before), ['Kodex']);
  assert.deepEqual(words(shiftMarks(text, 'the Kodex app now', marks)), ['Kodex']);
  for (const [after, why] of [
    ['the Kodax app', 'edited inside'], ['the Kodexs app', 'typed onto its end'], ['the xKodex app', 'typed onto its start'],
    ['the Kodexapp', 'the space after it deleted: glued to the next word'], ['the app', 'deleted'],
  ]) assert.ok(!shiftMarks(text, after, marks)?.dictated?.some((span) => span.notes), why);
  assert.equal(shiftMarks(text, '', marks), undefined, 'emptied');
  assert.equal(shiftMarks(text, text, marks), marks);
});

test('shiftMarks: typing right before a noted word with equal letters never drops its note by chance', () => {
  const text = 'offer today';
  const marks = heard(text, ['today']);
  const typed = 'offer t today'; // " t" typed after "offer" – the diff alone would place it inside "today"
  assert.deepEqual(words(shiftMarks(text, typed, marks)), ['today']);
  const removed = shiftMarks(typed, text, shiftMarks(text, typed, marks));
  assert.deepEqual(words(removed), ['today'], 'and deleting it again');
});

test('shiftMarks: a dictated span loses only the edited part; typing right before it moves it along', () => {
  const text = 'note: buy milk and bread';
  const marks: TextMarks = { dictated: [{ start: 6, end: text.length }] };
  const typedBefore = 'note: please buy milk and bread';
  assert.deepEqual(spoken(typedBefore, shiftMarks(text, typedBefore, marks)), ['buy milk and bread']);
  const typedInside = 'note: buy milk, eggs and bread';
  assert.deepEqual(spoken(typedInside, shiftMarks(text, typedInside, marks)), ['buy milk', ' and bread']);
  const typedAfter = `${text}!`;
  assert.deepEqual(spoken(typedAfter, shiftMarks(text, typedAfter, marks)), ['buy milk and bread']);
});

test('marksFor: only the spans inside the sent text, moved to its start; a dictated span over all of it goes unless it holds notes', () => {
  const text = '  hello Kodex  ';
  const marks = heard(text, ['Kodex'], 'hello Kodex');
  assert.deepEqual(marksFor(text, marks, 'hello Kodex'), heard('hello Kodex', ['Kodex']));
  assert.equal(marksFor(text, { dictated: [{ start: 2, end: 13 }] }, 'hello Kodex'), undefined);
  const mixed: TextMarks = { dictated: [{ start: 8, end: 13 }] };
  assert.deepEqual(marksFor(text, mixed, 'hello Kodex'), { dictated: [{ start: 6, end: 11 }] });
  const slash = '/important call Kodex';
  assert.deepEqual(words(marksFor(slash, heard(slash, ['Kodex'], 'call Kodex'), 'call Kodex')), ['Kodex']);
  const short = '/important t ';
  assert.deepEqual(marksFor(short, { dictated: [{ start: 11, end: 12, notes: ['said twice'] }] }, 't'), { dictated: [{ start: 0, end: 1, notes: ['said twice'] }] },
    'the body is the end of the text, not the first equal letters in the command');
  assert.equal(marksFor(text, undefined, 'hello'), undefined);
  assert.equal(marksFor(text, marks, 'other'), undefined);
});

test('2.1.114: a dictated span names its take until its words are changed; two takes that touch stay two; who speaks moves along', () => {
  const one = insertMarked('Note:', undefined, null, 'buy milk', 'take_1');
  const second = insertMarked(one.text, one.marks, null, 'and bread', 'take_2');
  const two = { text: second.text, marks: { ...second.marks, speakers: [{ at: second.text.indexOf('and'), name: 'Mara' }] } };
  assert.equal(two.text, 'Note: buy milk and bread');
  const files = (marks: TextMarks | undefined) => (marks?.dictated ?? []).map((span) => span.file);
  assert.deepEqual(files(two.marks), ['take_1', 'take_2']);
  const moved = shiftMarks(`A ${two.text}`, `A ${two.text}!`, shiftMarks(two.text, `A ${two.text}`, two.marks))!;
  assert.deepEqual(files(moved), ['take_1', 'take_2']);
  assert.deepEqual(moved.speakers, [{ at: `A ${two.text}`.indexOf('and'), name: 'Mara' }]);
  assert.deepEqual(files(shiftMarks(two.text, 'Note: buy silk and bread', two.marks)), [undefined, undefined, 'take_2'], 'an edit inside takes the name away');
  assert.deepEqual(files(marksFor(two.text, two.marks, 'and bread')), ['take_2'], 'the whole text spoken: the span stays, it names the recording');
  assert.deepEqual(files(joinMarks(one.marks, two.marks, 20)), ['take_1', 'take_1', 'take_2']);
});
