// Owner 20.12.2026: one open, simple tag format the transcriber and the agent both read – a mark over one or several
// words with how sure, other words and a short note (what was heard, the tone), who speaks, and each recording of a
// mixed message on its own. The text the person sees, copies and pastes holds no tag; the stored marks keep them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanMarks, formatMark, hasMarks, markedForAgent, spansFromInline, NAME_CHARS, NOTE_CHARS } from '../../../src/shared/voice/marks.ts';
import { marksFor } from '../../../src/ui/chat/composer/draft-marks.ts';

const TAGGED = '⟦@Anna⟧ Wir treffen uns ⟦?am Donnerstag|55%|am Dienstag 30%|leise, Straßenlärm⟧ bei ⟦?Kasse|60%|Tasse 25%⟧. ⟦@Ben⟧ ⟦~laughs⟧ Passt mir.';

test('spansFromInline: a note, a multi-word reading and speakers become spans; the text holds no tag', () => {
  const { text, marks } = spansFromInline(TAGGED);
  assert.equal(text, 'Wir treffen uns am Donnerstag bei Kasse. Passt mir.');
  assert.ok(!hasMarks(text), 'what is shown and copied is plain');
  assert.deepEqual(marks?.uncertain, [
    { start: 16, end: 29, pct: 55, alts: [{ t: 'am Dienstag', pct: 30 }], note: 'leise, Straßenlärm' },
    { start: 34, end: 39, pct: 60, alts: [{ t: 'Tasse', pct: 25 }] },
  ]);
  assert.deepEqual(marks?.speakers, [{ at: 0, name: 'Anna' }, { at: 41, name: 'Ben' }]);
  assert.deepEqual(marks?.stamps, [{ at: 41, say: 'laughs' }]);
});

test('markedForAgent: the stored spans come back as the same tags (round trip)', () => {
  const { text, marks } = spansFromInline(TAGGED);
  const agent = markedForAgent(text, marks);
  assert.equal(agent, '⟦@Anna⟧ Wir treffen uns ⟦?am Donnerstag|55%|am Dienstag 30%|leise, Straßenlärm⟧ bei ⟦?Kasse|60%|Tasse 25%⟧. ⟦@Ben⟧ ⟦~laughs⟧ Passt mir.');
  assert.deepEqual(spansFromInline(agent), { text, marks });
});

test('formatMark: a note without other words keeps the empty field; separators in a note cannot break the mark', () => {
  assert.equal(formatMark({ reading: 'Kasse', percent: 55, alternatives: [], note: 'leise' }), '⟦?Kasse|55%||leise⟧');
  assert.equal(formatMark({ reading: 'x', alternatives: [{ text: 'a;b' }], note: 'a|b⟧c; d' }), '⟦?x||a,b|a b c, d⟧');
  assert.equal(formatMark({ reading: 'x', alternatives: [], note: 'n'.repeat(200) }).length, '⟦?x|||⟧'.length + NOTE_CHARS);
});

test('cleanMarks: speakers are checked like stamps – inside the text, a clean short name, no repeat of the same voice', () => {
  const text = 'Ja. Nein. Doch.';
  assert.deepEqual(cleanMarks(text, { speakers: [{ at: 0, name: 'Eva' }, { at: 4, name: 'Eva' }, { at: 10, name: '<b>Tom</b>' }, { at: 99, name: 'X' }, { at: 2, name: '' }] }),
    { speakers: [{ at: 0, name: 'Eva' }, { at: 10, name: 'b Tom b' }] });
  assert.equal(cleanMarks(text, { speakers: [{ at: 0, name: 'N'.repeat(100) }] })?.speakers?.[0].name.length, NAME_CHARS);
  assert.equal(cleanMarks(text, { uncertain: [{ start: 0, end: 2, pct: 40, alts: [], note: 7 }] })?.uncertain?.[0].note, undefined);
});

test('spansFromInline: a speaker glued to the words before still leaves a space; an unknown tag leaves nothing', () => {
  assert.equal(spansFromInline('Ja.⟦@Eva⟧Nein').text, 'Ja. Nein');
  assert.deepEqual(spansFromInline('Ja.⟦@Eva⟧Nein').marks?.speakers, [{ at: 4, name: 'Eva' }]);
  assert.equal(spansFromInline('Hallo ⟦@ Welt').text, 'Hallo Welt');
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
