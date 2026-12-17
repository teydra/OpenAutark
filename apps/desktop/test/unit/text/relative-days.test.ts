// Relative day counts (src/shared/text/when.ts relative(), src/runtime/tools/builtin/util.ts parseWhen, round 56 G + J):
// a fraction of weeks is turned into days before rounding and, with a clock beside it, is no automatic time; whole weeks are
// calendar days; a count outside the calendar is no time – the line stays as written, the tool refuses it, nothing throws.
// Owns: these assertions only. Never: a real clock (now is fixed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findTimes, wallOf } from '../../../src/shared/text/when.ts';
import { lineTodosOf } from '../../../src/shared/model/task-line.ts';
import { parseWhen } from '../../../src/runtime/tools/builtin/util.ts';

const TZ = 'Europe/Vienna';
const NOW = Date.parse('2026-12-17T09:00Z'); // Thu 17.12.2026, 10:00 in Vienna
const day = (text: string) => findTimes(text, NOW, TZ).map((phrase) => wallOf(phrase.at, TZ).date);

test('G: a fraction of weeks with a clock is no automatic time; whole weeks stay calendar days', () => {
  assert.deepEqual(findTimes('in 1,5 Wochen um 10', NOW, TZ), [], 'half a week plus a clock is ambiguous');
  assert.equal(parseWhen('in 1,5 Wochen um 10', NOW, TZ), undefined);
  assert.deepEqual(lineTodosOf('Call in 1,5 Wochen um 10', NOW, TZ).map((todo) => todo.at ?? null), [null]);
  assert.deepEqual(day('in 2 Wochen um 10'), ['2026-12-31']);
  assert.equal(parseWhen('in 2 Wochen um 10', NOW, TZ), Date.parse('2026-12-31T09:00Z'));
  assert.deepEqual(day('in 2,0 Wochen'), ['2026-12-31']);
  assert.deepEqual(day('in 1 week'), ['2026-12-24']);
  assert.deepEqual(day('in 1,5 Wochen'), ['2026-12-28'], 'a day alone is still offered, rounded after the days are counted');
});

test('J: a count outside the calendar is no time and throws nothing', () => {
  for (const text of ['Check in 1000000000 Tagen', 'in 1000000000 weeks', 'in 99999999999 Stunden']) {
    assert.deepEqual(findTimes(text, NOW, TZ), [], text);
    assert.doesNotThrow(() => lineTodosOf(text, NOW, TZ), text);
    assert.equal(parseWhen(text, NOW, TZ), undefined, text);
  }
  for (const text of ['in 1000000000d', '+1000000000d', 'P999999999D', '1e17']) assert.equal(parseWhen(text, NOW, TZ), undefined, text);
  assert.equal(parseWhen(1e20, NOW, TZ), undefined);
  assert.deepEqual(day('in 400 Tagen'), ['2028-01-21'], 'ordinary counts are unchanged');
  assert.equal(parseWhen('in 30d', NOW, TZ), NOW + 30 * 86_400_000);
});
