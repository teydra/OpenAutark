// Feedback delivery in words (src/ui/feedback/delivery.ts): the one action says Send (Einfach-Runde 29.11.2026: every page
// sends itself, so there is no Save and no "Send again"), and the screenshot row promises nothing public. No text names a PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { heldText, sendLabel, SHOT_HINT, SHOT_LABEL, SHOT_MISSING } from '../../../src/ui/feedback/delivery.ts';

test('the one action says Send, Sending… while it goes', () => {
  assert.equal(sendLabel(false), 'Send');
  assert.equal(sendLabel(true), 'Sending…');
});

test('the screenshot row is short and promises nothing public', () => {
  assert.equal(SHOT_LABEL, 'Screenshot');
  assert.equal(SHOT_HINT, 'Paint over anything private.');
  assert.equal(SHOT_MISSING, 'The window could not be captured.');
  for (const text of [SHOT_LABEL, SHOT_HINT, SHOT_MISSING]) assert.doesNotMatch(text, /GitHub|public/i);
});

test('owner 29.11.2026: no feedback text the person reads says "the PC" or "your PC"', () => {
  const read = (file: string) => readFileSync(new URL(`../../../src/${file}`, import.meta.url), 'utf8');
  for (const text of [heldText('window'), heldText('phone'), heldText('browser')]) assert.doesNotMatch(text, /\b(the|your) PC\b/);
  for (const file of ['ui/feedback/FeedbackPrivacy.tsx', 'ui/feedback/delivery.ts', 'ui/feedback/outbox.ts', 'runtime/tools/builtin/feedback.ts']) {
    const strings = read(file).split('\n').filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*') && !line.trim().startsWith('/**'));
    assert.doesNotMatch(strings.join('\n'), /\b(the|your) PC\b/i, file);
  }
});
