// Round 79 C, D: an Outlook "US Mountain Standard Time" is Arizona (no DST), and a clock time out of range is no time.
// Owns: these two checks and the Denver control. Never: a network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIcsTime } from '../../../src/runtime/calendar/sources/ics-time.ts';

const iso = (at: number | undefined) => (at === undefined ? undefined : new Date(at).toISOString());

test('C: US Mountain Standard Time is Arizona (UTC-7 all year); Mountain Standard Time stays Denver', () => {
  const arizona = parseIcsTime('20260714T090000', { TZID: 'US Mountain Standard Time' }, 'UTC');
  assert.equal(iso(arizona?.at), '2026-07-14T16:00:00.000Z');
  assert.equal(iso(parseIcsTime('20260714T090000', { TZID: 'Mountain Standard Time' }, 'UTC')?.at), '2026-07-14T15:00:00.000Z');
});

test('D: an impossible clock time is no time, a real one still reads', () => {
  for (const value of ['20260714T097500', '20260714T096000', '20260714T240000', '20260714T090075']) {
    assert.equal(parseIcsTime(value, {}, 'UTC'), undefined, value);
  }
  assert.equal(iso(parseIcsTime('20260714T093059Z', {}, 'UTC')?.at), '2026-07-14T09:30:59.000Z');
});
