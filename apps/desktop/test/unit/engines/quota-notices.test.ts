// CEO 20.12.2026 (4A12, 7-3.6): each engine's own quota / verification words end the turn as a limit or a hold, never as
// the agent's answer; a reset the words give becomes the account's wait.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noticeKind } from '../../../src/runtime/engines/acp/protocol.ts';
import { billingError } from '../../../src/runtime/engines/billing.ts';
import { limitFromText } from '../../../src/runtime/engines/quota-wait.ts';
import { codexLimit } from '../../../src/runtime/engines/codex/turn.ts';
import { holdRefusal } from '../../../src/shared/model/providers.ts';

const HOUR = 3_600_000;

test('Antigravity "Individual quota reached … Resets in 139h14m29s" is a limit that waits 139 hours', () => {
  const text = '⚠ Individual quota reached. Your quota will reset later. Resets in 139h14m29s.';
  assert.equal(noticeKind(text), 'limit');
  const error = limitFromText(text, 0);
  assert.equal(error.code, 'rate_limited');
  assert.equal(error.retryAfterMs, 139 * HOUR + 14 * 60_000 + 29_000);
});

test('"⚠ Verification Required" holds the account with a plain sentence for the person', () => {
  const text = '⚠ Verification Required. Please verify your account to continue.';
  assert.equal(noticeKind(text), 'verify');
  const error = billingError('Antigravity', text.replace(/^\u26A0\uFE0F?\s*/, ''), 'verify');
  assert.equal(error.code, 'unavailable');
  assert.equal(error.details?.billing, true);
  assert.equal(error.details?.why, 'verify');
  assert.match(error.message, /complete the verification/);
  assert.equal(holdRefusal({ reason: 'billing', why: 'verify', since: 0 }).name, 'Verification required');
});

test('quota and verification together: the quota wins (it cools and comes back)', () => {
  assert.equal(noticeKind('⚠ Individual quota reached. Resets in 2h.\n⚠ Verification Required'), 'limit');
});

test('an answer that only mentions verification is not a notice', () => {
  assert.equal(noticeKind('The build needs verification required by CI before merge.'), undefined);
});

test('Codex usageLimitExceeded with "try again in 2h 30m" waits that long and keeps its reason', () => {
  const error = codexLimit('usageLimitExceeded', "You've hit your usage limit. Try again in 2h 30m.");
  assert.equal(error.code, 'rate_limited');
  assert.ok(Math.abs((error.retryAfterMs ?? 0) - 2.5 * HOUR) < 1000);
  assert.equal(error.details?.reason, 'usageLimitExceeded');
});

test('Codex limit without a time keeps the default cooling (no guessed wait)', () => {
  const error = codexLimit('rateLimitExceeded', 'Rate limit exceeded.');
  assert.equal(error.retryAfterMs, undefined);
  assert.equal(error.details?.reason, 'rateLimitExceeded');
});
