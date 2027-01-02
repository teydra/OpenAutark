// B-044 shared limit texts (ui/lib/limits.ts) used by the quota rail and the account rows: window
// labels, the share left ('–' once a reset has passed), the countdown with its clock time, the two
// fixed plan slots ('–' while a reading is missing) and the Codex reset texts.
// Owns: nothing in production.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitSlots, otherWindows } from '../../../src/ui/lib/limits.ts';
import { type AccountLimits } from '../../../src/shared/model/providers.ts';
const NOW = Date.UTC(2026, 9, 25, 12, 13, 0);
test('limitSlots: the 5-hour and the weekly slot, "–" while missing; no 5-hour slot for a plan without one (#28); other windows only for the tooltip', () => {
  const empty = limitSlots(undefined, NOW);
  assert.deepEqual(empty, [{ name: '5h', label: '5-hour limit', line: '5-hour limit · –' }, { name: 'weekly', label: 'Weekly', line: 'Weekly · –' }]);
  const limits: AccountLimits = { readAt: NOW, windows: [
    { name: 'weekly-opus', windowMinutes: 10080, usedPercent: 20 },
    { name: 'weekly', windowMinutes: 10080, usedPercent: 25 },
  ] };
  const slots = limitSlots(limits, NOW);
  assert.deepEqual(slots.map((slot) => [slot.name, slot.left]), [['weekly', 75]], '#28: a plan without a 5-hour window shows no empty 5-hour bar');
  assert.equal(slots[0].line, 'Weekly · 75% left');
  assert.deepEqual(limitSlots({ readAt: NOW, windows: [] }, NOW).map((slot) => slot.name), ['5h', 'weekly'], 'a reading without any window: both slots wait');
  const both = limitSlots({ readAt: NOW, windows: [{ name: '5h', windowMinutes: 300, usedPercent: 99, resetsAt: NOW - 1 }, { name: 'weekly', windowMinutes: 10080, usedPercent: 25 }] }, NOW);
  assert.deepEqual(both.map((slot) => [slot.name, slot.line]), [['5h', '5-hour limit · –'], ['weekly', 'Weekly · 75% left']], 'a plan with a 5-hour window keeps its slot, "–" once its reset passed');
  assert.deepEqual(otherWindows(limits, NOW), ['Weekly · Opus · 80% left']);
});

test('2.1.118: a plan that counts by the month alone shows the month in the place of the week; beside a week it is a further window', () => {
  const month = { name: 'monthly', windowMinutes: 43_200, usedPercent: 40 };
  const alone: AccountLimits = { readAt: NOW, windows: [month] };
  assert.deepEqual(limitSlots(alone, NOW).map((slot) => [slot.name, slot.line]), [['monthly', 'Monthly · 60% left']]);
  assert.deepEqual(otherWindows(alone, NOW), [], 'named once');
  const both: AccountLimits = { readAt: NOW, windows: [month, { name: 'weekly', windowMinutes: 10080, usedPercent: 25 }] };
  assert.deepEqual(limitSlots(both, NOW).map((slot) => slot.name), ['weekly']);
  assert.deepEqual(otherWindows(both, NOW), ['Monthly · 60% left']);
});
