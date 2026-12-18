// The small readings of a call's plain text (src/runtime/calls/voice-text.ts): the form of silence, and words a person
// reads with no tag left in them.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSilence, untagged } from '../../../src/runtime/calls/voice-text.ts';

// FIXES-3 E1 (18.11.2026): Haiku spoke its silence on an aside ("Das Gespräch ist nicht für mich …"), 2 of 2.
test('silence has a form, read tolerantly; words written beside it are silence too', () => {
  for (const text of ['<silent/>', ' <silent />\n', '<as name="Ava"><silent/>', '<silent></silent> <main next>Den Kellerschlüssel suchen</main>', 'Das Gespräch ist nicht für mich. <silent/>']) {
    assert.equal(isSilence(text), true, text);
  }
  for (const text of ['', '   ', 'Ja, alles fertig.', 'I stay silent.', '<sil']) assert.equal(isSilence(text), false, text);
});

test('untagged: no tag is left, also one written loosely or never closed', () => {
  assert.equal(untagged('<as name="Ava">Ich schau nach. <main now>Find the numbers</main now>'), 'Ich schau nach. Find the numbers');
  assert.equal(untagged('Ok <main weird>x</main>\n dann.'), 'Ok x dann.');
  assert.equal(untagged('Ok. <main now'), 'Ok.');
});
