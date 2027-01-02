// Teleprompter: short scripts fit (no scrolling), long ones scroll; the scroll step is bounded. F23: the script follows
// the speaker – the last script word the heard words reached, their words per minute, the pace in px/s and the pull.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROMPTER_SPEEDS, followScript, followSpeed, prompterPace, prompterScrolls, prompterStep, wordSpans, wordsOf, wordsPerMinute } from '../../../src/ui/blocks/ui/prompter.ts';

test('a script that fits the capped box does not scroll; a longer one does', () => {
  // Box max 300px incl. 32px padding → 268px of text fit.
  assert.equal(prompterScrolls(113, 300, 32), false, 'three lines');
  assert.equal(prompterScrolls(268, 300, 32), false, 'exactly full');
  assert.equal(prompterScrolls(269, 300, 32), false, 'sub-pixel rounding tolerated');
  assert.equal(prompterScrolls(400, 300, 32), true);
  assert.equal(prompterScrolls(280, 300), false, 'no padding given');
});

test('the script follows the heard words forward, passing over what stands nowhere in it', () => {
  const script = wordsOf('Heute zeige ich euch, wie man in drei Minuten eine Aufnahme macht und sie direkt verschickt.');
  assert.equal(followScript(script, []), -1, 'nothing heard yet');
  assert.equal(followScript(script, wordsOf('Heute zeige ich')), 2);
  assert.equal(followScript(script, wordsOf('Okay los, heute zeige ich euch')), 3, 'words before the script are passed over');
  assert.equal(followScript(script, wordsOf('heute zeige ich euch wie man in drei Minuten eine Aufnahmen')), 10, 'a heard ending may differ');
  assert.equal(followScript(script, wordsOf('heute zeige ich euch äh wie man')), 5, 'a filler is passed over');
  assert.equal(followScript(script, wordsOf('heute zeige ich euch die man')), 5, 'a misheard word is skipped, the next one matches');
  assert.equal(followScript(script, wordsOf('heute zeige ich euch Aufnahme')), 10, 'a long word a few words ahead moves the place there');
});

test('three heard words in a row further on than the look-ahead move the place there (a skipped part)', () => {
  const script = wordsOf(`Am Anfang steht die Begrüßung. ${'Dann kommt ein langer Teil voller Worte. '.repeat(4)}Zum Schluss bedanke ich mich herzlich bei allen.`);
  const end = script.indexOf('herzlich');
  assert.equal(followScript(script, wordsOf('am anfang steht die begrüßung zum schluss bedanke ich mich herzlich')), end);
  assert.equal(followScript(script, wordsOf('am anfang steht die begrüßung ich mich')), 4, 'two short words far ahead are no proof');
});
