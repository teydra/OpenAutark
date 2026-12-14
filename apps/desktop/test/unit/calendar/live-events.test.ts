// Live calendar rows reach a person's device only for their own calendar and the company's (runtime/people/events.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPANY_CALENDAR } from '../../../src/shared/model/calendar.ts';
import { personMayReceive } from '../../../src/runtime/people/events.ts';

test('a person hears their own and the company calendar, nobody else\'s', () => {
  const scope = { kind: 'person', personId: 'per_a', deviceId: 'd', tokenId: 't', role: 'member', secure: true } as const;
  const hears = (ownerId: string) => ['calendar.upserted', 'calendar.removed'].map((event) =>
    personMayReceive({} as never, scope, 'tasks', event as 'calendar.upserted', { id: 'c1', ownerId }));
  assert.deepEqual(hears('per_a'), [true, true]);
  assert.deepEqual(hears(COMPANY_CALENDAR), [true, true]);
  assert.deepEqual(hears('human'), [false, false]);
  assert.deepEqual(hears('per_b'), [false, false]);
});
