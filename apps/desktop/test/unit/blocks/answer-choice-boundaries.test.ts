// Round 60 J: when a picked option's own text holds the ", " separator, the line shows where each option starts and ends,
// so one bundled option and two separate picks no longer read the same. Ordinary lists stay "A, B".
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerText } from '../../../src/shared/blocks/answer-text.ts';

const block = { type: 'choice', multi: true, options: ['Red, Blue', 'Red', 'Blue', 'Green'] };

test('J: the bundle and the two separate picks read differently, in the full line and in order', () => {
  const one = answerText(block, { choices: ['Red, Blue'] });
  const two = answerText(block, { choices: ['Red', 'Blue'] });
  assert.notEqual(one, two);
  assert.equal(one, '"Red, Blue"');
  assert.equal(two, 'Red, Blue');
  assert.equal(answerText(block, { choices: ['Green', 'Red, Blue'] }), '"Green", "Red, Blue"');
  assert.equal(answerText(block, { choices: ['Red, Blue', 'Red'] }), '"Red, Blue", "Red"');
});

test('J: ordinary lists and a single choice stay plain', () => {
  assert.equal(answerText(block, { choices: ['Green', 'Red'] }), 'Green, Red');
  assert.equal(answerText({ type: 'choice', options: ['Paris, Texas', 'London'] }, { choice: 'Paris, Texas' }), 'Paris, Texas');
});
