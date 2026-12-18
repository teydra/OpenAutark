// Round 79 (A, B): a Google date-time without an offset reads in the zone Google names, and a remote copy that shows the
// person as free is not the busy block the app asked for.
// Owns: occurrenceOf's offsetless times and sameMirror's transparency. Never: the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mirrorBody, occurrenceOf, sameMirror } from '../../../src/runtime/calendar/sources/google-events.ts';

const iso = (ms: number) => new Date(ms).toISOString();
const times = (suffix: string, zone: string | undefined) => {
  const time = (clock: string) => ({ dateTime: `2026-07-14T${clock}${suffix}`, ...(zone ? { timeZone: zone } : {}) });
  const o = occurrenceOf({ id: 'g', start: time('09:00:30'), end: time('10:00:30') }, 'Europe/Vienna')!;
  return [iso(o.startAt), iso(o.endAt)];
};

test('an offsetless date-time reads in the zone Google names; an explicit offset stays authoritative', () => {
  assert.deepEqual(times('', 'America/New_York'), ['2026-07-14T13:00:30.000Z', '2026-07-14T14:00:30.000Z']);
  assert.deepEqual(times('-04:00', 'America/New_York'), ['2026-07-14T13:00:30.000Z', '2026-07-14T14:00:30.000Z']);
  assert.deepEqual(times('Z', 'America/New_York'), ['2026-07-14T09:00:30.000Z', '2026-07-14T10:00:30.000Z']);
});

test('a remote copy that shows free is not the busy block; no transparency counts as busy', () => {
  const body = mirrorBody({ id: 'row', kind: 'event', title: 'Review', state: 'planned', startAt: 1800000000000, endAt: 1800003600000 } as never, { zone: 'UTC' });
  assert.equal(body.transparency, 'opaque');
  assert.equal(sameMirror({ id: 'g', ...body, transparency: 'transparent' }, body), false);
  assert.equal(sameMirror({ id: 'g', ...body, transparency: 'opaque' }, body), true);
  assert.equal(sameMirror({ id: 'g', ...body, transparency: undefined }, body), true);
});

test('a title too long for Google is never cut inside an emoji', () => {
  const row = { id: 'ev_1', kind: 'event', state: 'planned', title: `${'a'.repeat(198)}😀 and more`, startAt: 0, endAt: 3_600_000 } as unknown as Parameters<typeof mirrorBody>[0];
  assert.equal(mirrorBody(row, { zone: 'UTC' }).summary, `${'a'.repeat(198)}…`);
});
