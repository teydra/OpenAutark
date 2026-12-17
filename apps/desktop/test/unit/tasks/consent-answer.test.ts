// One consent rule for every question only the person answers (tasks/consent-answer.ts; used by old-data/consent.ts):
// only the option value, once.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saidYes } from '../../../src/runtime/tasks/consent-answer.ts';

test('one consent rule for every question: only the value, once', () => {
  assert.equal(saidYes({ choice: 'yes' }), true);
  assert.equal(saidYes({ choices: ['yes'] }), true);
  assert.equal(saidYes({ choices: ['yes', 'no'] }), false);
  assert.equal(saidYes({ choice: 'Yes, please' }), false, 'a label is not the value');
  assert.equal(saidYes({ text: 'yes' }), false, 'typed words are not a click');
  assert.equal(saidYes({ declined: true, choice: 'yes' }), false);
});