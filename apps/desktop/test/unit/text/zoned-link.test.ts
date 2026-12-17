// Round 56 B + C: a pasted zoned timestamp ("2026-12-24T09:00Z") is ONE phrase that means the instant it says – the same one
// the agent's parseWhen reads – and a link is one indivisible word: it neither joins a day to a clock across it, nor is
// cut out of the title by a phrase, nor holds a time of its own.
// Owns: these assertions only. Never: a real clock (now is fixed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findTimes } from '../../../src/shared/text/when.ts';
import { lineTodosOf, pick, timesOf, NO_CHOICE } from '../../../src/shared/model/task-line.ts';
import { parseWhen } from '../../../src/runtime/tools/builtin/util.ts';

const ZONE = 'Europe/Vienna';
const NOW = Date.parse('2026-12-17T09:00Z'); // Thu 17.12.2026, 10:00 in Vienna

test('B: a UTC timestamp is one phrase, read as UTC, with its Z in the span and out of the title', () => {
  const text = 'Call 2026-12-24T09:00Z';
  const found = findTimes(text, NOW, ZONE);
  assert.deepEqual(found.map((p) => [p.start, p.end, p.text, p.at]), [[5, text.length, '2026-12-24T09:00Z', Date.UTC(2026, 11, 24, 9, 0)]]);
  assert.deepEqual(lineTodosOf(text, NOW, ZONE), [{ title: 'Call', at: Date.UTC(2026, 11, 24, 9, 0) }]);
  assert.deepEqual(lineTodosOf('Call 2026-12-24T09:00Z please', NOW, ZONE), [{ title: 'Call please', at: Date.UTC(2026, 11, 24, 9, 0) }]);
});

test('B: numeric offsets, seconds, fractions and a space for the T mean what the agent reads', () => {
  const cases: Array<[string, number]> = [
    ['2026-12-24T09:00+02:00', Date.UTC(2026, 11, 24, 7, 0)],
    ['2026-12-24T09:00:30-05:00', Date.UTC(2026, 11, 24, 14, 0, 30)],
    ['2026-12-24T09:00+0530', Date.UTC(2026, 11, 24, 3, 30)],
    ['2026-12-24T09:00:00.250Z', Date.UTC(2026, 11, 24, 9, 0, 0, 250)],
    ['2026-12-24 09:00Z', Date.UTC(2026, 11, 24, 9, 0)],
  ];
  for (const [stamp, at] of cases) {
    assert.deepEqual(findTimes(`Call ${stamp}`, NOW, ZONE).map((p) => [p.text, p.at]), [[stamp, at]], stamp);
    assert.deepEqual(lineTodosOf(`Call ${stamp}`, NOW, ZONE), [{ title: 'Call', at }], stamp);
    assert.equal(parseWhen(stamp, NOW, ZONE), at, `the tool reads ${stamp} the same`);
  }
});

test('B: an impossible zoned timestamp and a spaced time range are no zoned moment', () => {
  for (const text of ['Call 2027-02-29T10:00Z', 'Call 2026-12-24T25:00Z', 'Call 2026-12-24T09:00+02:75']) {
    assert.equal(findTimes(text, NOW, ZONE).some((p) => /z$|[+-]\d\d:\d\d$/i.test(p.text)), false, text);
  }
  const [range] = findTimes('Meeting 2026-12-24 09:00-10:00', NOW, ZONE);
  assert.deepEqual([range.text, range.at], ['2026-12-24 09:00', Date.UTC(2026, 11, 24, 8, 0)], 'the range starts at 09:00 Vienna, not at an offset');
});

test('B: a timestamp without a zone stays a wall time in the zone', () => {
  assert.deepEqual(lineTodosOf('Call 2026-12-24T09:00', NOW, ZONE), [{ title: 'Call', at: Date.UTC(2026, 11, 24, 8, 0) }]);
});

test('C: a link between a day and a clock keeps both apart and stays in the title', () => {
  const text = 'Check tomorrow https://x.at at 9';
  assert.deepEqual(findTimes(text, NOW, ZONE).map((p) => p.text), ['tomorrow', 'at 9']);
  assert.deepEqual(lineTodosOf(text, NOW, ZONE), [{ title: text }], 'two phrases: none is used until picked');
  const [day, clock] = timesOf(text, NOW, ZONE);
  assert.equal(lineTodosOf(text, NOW, ZONE, pick(NO_CHOICE, day))[0].title, 'Check https://x.at at 9');
  assert.equal(lineTodosOf(text, NOW, ZONE, pick(NO_CHOICE, clock))[0].title, 'Check tomorrow https://x.at');
});

test('C: a day or clock written inside a link is no phrase; the one outside is', () => {
  assert.deepEqual(findTimes('see https://x.io/15:00 then', NOW, ZONE), []);
  assert.deepEqual(findTimes('Open https://x.at/tomorrow', NOW, ZONE), []);
  assert.deepEqual(lineTodosOf('Open https://x.at/tomorrow at 9', NOW, ZONE), [{ title: 'Open https://x.at/tomorrow', at: Date.UTC(2026, 11, 18, 8, 0) }]);
  assert.deepEqual(lineTodosOf('Call https://x.at 9 Uhr', NOW, ZONE), [{ title: 'Call https://x.at', at: Date.UTC(2026, 11, 18, 8, 0) }]);
});
