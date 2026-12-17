// Round 60 A: a one-tap notice sends the tapped LABEL as the choice, and the receipt looks a choice up as a VALUE first.
// When one option's label is another option's value, the tap would read as the wrong option – so such an ask gets no quick
// buttons (the person opens it). Ordinary label-only buttons and confirms stay.
// Owns: these assertions. Never: a phone or a notification.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerText, noticeButtons } from '../../../src/shared/blocks/answer-text.ts';

test('a label that is another option\'s value gets no quick buttons; a tap never reads as the other option', () => {
  const block = { type: 'choice', options: [{ label: 'Keep', value: 'stay' }, { label: 'Delete', value: 'Keep' }] };
  assert.equal(noticeButtons(block), undefined, 'the phone cannot say which option was tapped');
  assert.equal(answerText(block, { choice: 'Keep' }), 'Delete', 'a value answer (desktop, deadline) still reads by value');
});

test('a plain option text equal to another option\'s value gets none either', () => {
  assert.equal(noticeButtons({ type: 'choice', options: ['Keep', { label: 'Delete', value: 'Keep' }] }), undefined);
});

test('ordinary asks keep their buttons: own values, plain strings, a value equal to its own label', () => {
  assert.deepEqual(noticeButtons({ type: 'choice', options: [{ label: 'Draft', value: 'd' }, 'Wait'] }), ['Draft', 'Wait']);
  assert.deepEqual(noticeButtons({ type: 'choice', options: [{ label: 'Keep', value: 'Keep' }, { label: 'Delete', value: 'delete' }] }), ['Keep', 'Delete']);
});
