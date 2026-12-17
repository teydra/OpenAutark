// Round 56 A + H: an impossible ISO date (2027-02-29) is refused by both readers – the task line's finder (shared/text/when.ts)
// leaves the text whole with no automatic time, the agent's parseWhen (runtime/tools/builtin/util.ts) answers none with or without
// a zone – while valid leap days and the textual GMT form keep working.
// Owns: these assertions only. Never: a real clock.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as when from '../../../src/shared/text/when.ts';
import { lineTodosOf } from '../../../src/shared/model/task-line.ts';
import { parseWhen } from '../../../src/runtime/tools/builtin/util.ts';

const ZONE = 'Europe/Vienna';
const NOW = Date.parse('2026-12-17T09:00Z'); // Thu 17.12.2026, 10:00 in Vienna

test('the shared check: real calendar days and clocks only', () => {
  assert.equal(when.isRealIso(2028, 2, 29), true, 'leap day 2028');
  assert.equal(when.isRealIso(2027, 2, 29), false, 'no leap day 2027');
  assert.equal(when.isRealIso(2100, 2, 29), false, 'no leap day 2100');
  assert.equal(when.isRealIso('2026', '04', '31'), false);
  assert.equal(when.isRealIso(2026, 13, 1), false);
  assert.equal(when.isRealIso(2026, 12, 24, 23, 59, 59), true);
  assert.equal(when.isRealIso(2026, 12, 24, 24, 0), false);
  assert.equal(when.isRealIso(2026, 12, 24, 10, 60), false);
});

test('A: the task line keeps "Call 2027-02-29T10:00" whole, with no time', () => {
  assert.deepEqual(lineTodosOf('Call 2027-02-29T10:00', NOW, ZONE), [{ title: 'Call 2027-02-29T10:00' }]);
  assert.deepEqual(when.findTimes('Call 2027-02-29T10:00', NOW, ZONE), []);
  assert.deepEqual(lineTodosOf('Call 2027-02-29 10:00:30', NOW, ZONE), [{ title: 'Call 2027-02-29 10:00:30' }]);
  assert.deepEqual(lineTodosOf('Call 2027-02-29T10:00:30.5', NOW, ZONE), [{ title: 'Call 2027-02-29T10:00:30.5' }]);
});

test('A: a valid ISO date with its clock, and a lone invalid date, behave as before', () => {
  assert.deepEqual(lineTodosOf('Call 2028-02-29T10:00', NOW, ZONE), [{ title: 'Call', at: Date.parse('2028-02-29T09:00Z') }]);
  assert.deepEqual(lineTodosOf('Call 2026-12-24T09:00', NOW, ZONE), [{ title: 'Call', at: Date.parse('2026-12-24T08:00Z') }]);
  assert.deepEqual(lineTodosOf('Call 2027-02-29', NOW, ZONE), [{ title: 'Call 2027-02-29' }]);
  assert.deepEqual(lineTodosOf('Call tomorrow at 9', NOW, ZONE), [{ title: 'Call', at: Date.parse('2026-12-18T08:00Z') }]);
});

test('H: the agent reader refuses the impossible date with and without a zone', () => {
  assert.equal(parseWhen('2027-02-29T10:00', NOW, ZONE), undefined);
  assert.equal(parseWhen('2027-02-29T10:00Z', NOW, ZONE), undefined);
  assert.equal(parseWhen('2027-02-29T10:00:00+02:00', NOW, ZONE), undefined);
  assert.equal(parseWhen('2026-04-31T10:00:00.000Z', NOW, ZONE), undefined);
  assert.equal(parseWhen('2026-12-24T24:00Z', NOW, ZONE), undefined);
  assert.equal(parseWhen('2026-12-24T10:60Z', NOW, ZONE), undefined);
});

test('H: valid leap days, offsets and the textual GMT form keep working', () => {
  assert.equal(parseWhen('2028-02-29T10:00Z', NOW, ZONE), Date.UTC(2028, 1, 29, 10, 0));
  assert.equal(parseWhen('2028-02-29T10:00:00+02:00', NOW, ZONE), Date.UTC(2028, 1, 29, 8, 0));
  assert.equal(parseWhen('2026-12-24T09:00:00.000Z', NOW, ZONE), Date.UTC(2026, 11, 24, 9, 0));
  assert.equal(parseWhen('Tue, 24 Nov 2026 09:00:00 GMT', NOW, ZONE), Date.UTC(2026, 10, 24, 9, 0));
  assert.equal(parseWhen('2028-02-29T10:00', NOW, ZONE), Date.UTC(2028, 1, 29, 9, 0));
});
