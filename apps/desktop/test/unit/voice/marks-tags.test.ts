// Owner 20.12.2026: the agent reads who speaks, and each recording of a mixed message on its own. The text the person sees,
// copies and pastes holds no tag; the stored marks keep them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanMarks, markedForAgent } from '../../../src/shared/voice/marks.ts';
import { marksFor } from '../../../src/ui/chat/composer/draft-marks.ts';

test('cleanMarks: speakers are checked – inside the text, a clean short name, no repeat of the same voice', () => {
  const text = 'Ja. Nein. Doch.';
  assert.deepEqual(cleanMarks(text, { speakers: [{ at: 0, name: 'Eva' }, { at: 4, name: 'Eva' }, { at: 10, name: '<b>Tom</b>' }, { at: 99, name: 'X' }, { at: 2, name: '' }] }),
    { speakers: [{ at: 0, name: 'Eva' }, { at: 10, name: 'b Tom b' }] });
  assert.equal(cleanMarks(text, { speakers: [{ at: 0, name: 'N'.repeat(100) }] })?.speakers?.[0].name.length, 40);
});

test('cuts: two recordings with typed text between, or none, each keep their own Diktat tags', () => {
  const text = 'Erste Aufnahme. getippt Zweite Aufnahme. Dritte.';
  const dictated = [{ start: 0, end: 15 }, { start: 24, end: 40 }, { start: 41, end: 48 }];
  assert.equal(markedForAgent(text, { dictated }), '⟦Diktat⟧Erste Aufnahme.⟦/Diktat⟧ getippt ⟦Diktat⟧Zweite Aufnahme.⟦/Diktat⟧ ⟦Diktat⟧Dritte.⟦/Diktat⟧');
  const touching = 'EinsZwei';
  assert.equal(markedForAgent(touching, { dictated: [{ start: 0, end: 4 }, { start: 4, end: 8 }] }), '⟦Diktat⟧Eins⟦/Diktat⟧⟦Diktat⟧Zwei⟦/Diktat⟧');
});

test('marksFor: one recording over the whole message is the message itself; two recordings keep where it was cut', () => {
  assert.equal(marksFor('Hallo Welt', { dictated: [{ start: 0, end: 10 }] }, 'Hallo Welt'), undefined);
  assert.deepEqual(marksFor('Hallo. Welt.', { dictated: [{ start: 0, end: 6 }, { start: 7, end: 12 }] }, 'Hallo. Welt.'), { dictated: [{ start: 0, end: 6 }, { start: 7, end: 12 }] });
});
