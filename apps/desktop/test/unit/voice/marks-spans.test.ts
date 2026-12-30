// src/shared/voice/marks.ts: what travels beside a person's plain text (B-082) – spans from anywhere are checked against the
// text and capped; marks from before 0.3.78, in a stored text or a client's spans, read as plain words with notes.
// Owns: these assertions only. Never: a recognizer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanMarks, markedForAgent, MAX_SPANS, plainOfOld } from '../../../src/shared/voice/marks.ts';

test('cleanMarks: spans inside the text, sorted, no overlaps, capped; junk dropped; nothing left is undefined', () => {
  const text = 'eins zwei drei';
  for (const junk of [undefined, 'x', [], { dictated: [{ start: 3, end: 3 }] }]) assert.equal(cleanMarks(text, junk), undefined);
  assert.deepEqual(cleanMarks(text, {
    dictated: [
      { start: 5, end: 9, notes: ['"zwei" 60 %', 7, '  '] },
      { start: 0, end: 4 },
      { start: 2, end: 6 }, // overlaps the first kept one
      { start: 10, end: 99 }, // outside the text
      { start: 1.5, end: 3 },
      null,
    ],
    extra: true,
  }), { dictated: [{ start: 0, end: 4 }, { start: 5, end: 9, notes: ['"zwei" 60 %'] }] });
  // UTF-16: offsets count code units; an edge between the two halves of one character is no span edge
  const emoji = 'ok 👍 gut';
  assert.deepEqual(cleanMarks(emoji, { dictated: [{ start: 3, end: 5 }] }), { dictated: [{ start: 3, end: 5 }] });
  assert.equal(cleanMarks(emoji, { dictated: [{ start: 4, end: 8 }] }), undefined);
  const many = Array.from({ length: MAX_SPANS + 50 }, (_, i) => ({ start: i, end: i + 1 }));
  assert.equal(cleanMarks('x'.repeat(400), { dictated: many })?.dictated?.length, MAX_SPANS);
});

test('marks from before 0.3.78: a stored text and an older phone\'s spans read as plain words, the rest as notes', () => {
  const stored = '⟦@Anna⟧ Wir treffen uns ⟦?am Donnerstag|55%|am Dienstag 30%|leise⟧ bei ⟦?Kasse|60%|Tasse 25%⟧. ⟦@Ben⟧ ⟦~laughs⟧ Passt mir ⟦?…|0%⟧.';
  const { text, marks } = plainOfOld(stored);
  assert.equal(text, 'Wir treffen uns am Donnerstag bei Kasse. Passt mir .');
  assert.deepEqual(marks?.speakers, [{ at: 0, name: 'Anna' }, { at: 41, name: 'Ben' }]);
  assert.deepEqual(marks?.dictated?.[0].notes, ['laughs', '"am Donnerstag" 55%, maybe "am Dienstag" 30%; leise', '"Kasse" 60%, maybe "Tasse" 25%']);
  assert.deepEqual(plainOfOld('nur Text'), { text: 'nur Text' });
  assert.equal(plainOfOld('Ja.⟦@Eva⟧Nein').text, 'Ja. Nein');
  assert.equal(plainOfOld('zur ⟦?Kasse|60%|Tasse 25%|leise] dort').text, 'zur Kasse dort', 'closed by an ordinary bracket');

  const phone = { uncertain: [{ start: 16, end: 29, pct: 55, alts: [{ t: 'am Dienstag', pct: 30 }] }], stamps: [{ at: 41, say: 'pause 3 s' }] };
  assert.equal(markedForAgent(text, phone as never, false), `${text}\n⟦Heard: "am Donnerstag" 55 %, maybe "am Dienstag" 30 % · pause 3 s before "Passt mir ."⟧`);
});
