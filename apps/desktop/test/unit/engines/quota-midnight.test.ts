// A daily quota comes back at tomorrow's Pacific midnight, also across the two clock changes (23 and 25 hour days).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitFromText, quotaOf } from '../../../src/runtime/engines/quota-wait.ts';

test('a daily quota resets at the real Pacific midnight on clock-change days', () => {
  for (const [now, midnight] of [
    ['2026-03-08T08:30Z', '2026-03-09T07:00Z'], // 00:30 PST, the day loses an hour
    ['2026-11-01T07:30Z', '2026-11-02T08:00Z'], // 00:30 PDT, the day gains one
    ['2026-12-16T08:30Z', '2026-12-17T08:00Z'], // a plain day
  ]) {
    const reset = quotaOf(limitFromText('Daily quota exceeded', Date.parse(now)).details)!.resetsAt!;
    assert.equal(new Date(reset).toISOString(), new Date(midnight).toISOString(), now);
  }
});
