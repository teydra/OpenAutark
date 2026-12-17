// Round 60 B+I (research/2026-12-17-round60.md): what the person typed reaches their line as typed.
// B: an "Other" text that equals another option's value is not that option. I: a 64-hex text in a plain text field is not a stored file.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerText } from '../../../src/shared/blocks/answer-text.ts';

const HASH = 'a'.repeat(32) + 'b'.repeat(32);

test('B: an Other text equal to an option value stays as typed; a click on that option still reads its label', () => {
  const block = { type: 'choice', options: [{ label: 'Paris, Texas', value: 'Paris' }, 'London'], allowOther: true };
  assert.equal(answerText(block, { choice: 'Paris', other: 'Paris' }), 'Paris', 'single: typed Paris');
  assert.equal(answerText({ ...block, multi: true }, { choices: ['London', 'Paris'], other: 'Paris' }), 'London, Paris', 'multiple: typed Paris after a pick');
  assert.equal(answerText({ ...block, multi: true }, { choices: ['Paris'], other: 'Paris' }), 'Paris');
  assert.equal(answerText(block, { choice: 'Paris' }), 'Paris, Texas', 'a click on the option');
});

test('I: a typed 64-hex checksum in a text field is shown as typed; a file field still shows the file', () => {
  const widget = { type: 'form', fields: [{ name: 'sum', label: 'Entry', kind: 'text' }, { name: 'doc', label: 'Document', kind: 'file' }] };
  assert.equal(answerText(widget, { values: { sum: HASH } }), `Entry: ${HASH}`);
  assert.equal(answerText(widget, { values: { sum: HASH } }, () => undefined), `Entry: ${HASH}`);
  assert.equal(answerText(widget, { values: { doc: HASH } }), 'Document: a file');
  assert.equal(answerText(widget, { values: { doc: HASH } }, () => 'plan.pdf'), 'Document: plan.pdf');
});
