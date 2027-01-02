// B-082 – what a draft knows beside its text (ui/chat/composer/draft-marks.ts): a take goes in at its target, edits
// elsewhere move it, an edit that touches a word ends the note about it (also typed onto it as one word), a dictated part
// loses only the edited piece, typing right before a dictated part moves it along, and the send takes only the spans inside
// the sent text.
// Owns: these assertions only. Never: a DOM or the draft store.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TextMarks } from '../../../src/shared/voice/marks.ts';
import { insertMarked, joinMarks, marksFor, shiftMarks } from '../../../src/ui/chat/composer/draft-marks.ts';

const doubt = (word: string) => `"${word}" 55 %, maybe "Kotex"`;
/** `part` of `text` (all of it without one) as spoken, with a note about each of `unsure`. */
const heard = (text: string, unsure: string[], part = text): TextMarks => ({ dictated: [{ start: text.indexOf(part), end: text.indexOf(part) + part.length, notes: unsure.map(doubt) }] });
/** The words the notes still beside the text are about. */
const words = (marks: TextMarks | undefined) => (marks?.dictated ?? []).flatMap((span) => (span.notes ?? []).map((note) => note.split('"')[1]));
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
