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
