// Round 64 E: a calendar.list answer that was in flight while a change arrived does not undo the change (shared window).
// Owns: these assertions. Never: the desktop views (their own replay is tested in day-store.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import type { EventMap, EventName } from '../../../src/shared/api/events.ts';
import type { LoadCall } from '../../../src/ui/lib/load.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { calendarWindow, loadDay, wireDay } from '../../../src/ui/lib/day-store.ts';

const TZ = 'Europe/Berlin';
const H = 3_600_000;
const T0 = Date.UTC(2026, 9, 23, 22);
const range = { from: T0, to: T0 + 24 * H };
const event = (id: string, patch: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id, ownerId: 'human', kind: 'event', startAt: T0 + 9 * H, endAt: T0 + 10 * H, sourceId: 'local', setBy: 'person',
  state: 'planned', createdBy: 'human', rev: 1, createdAt: 1, updatedAt: 1, ...patch,
});
const answer = (events: CalendarEvent[]) => ({ events, tasks: [], tz: TZ, staleSources: [] });

function setup() {
  session.value = { kind: 'device', allowedMethods: ['calendar.list'] } as never;
  calendarWindow.value = null;
  const listeners: Record<string, (data: never) => void> = {};
  const off = wireDay({ on: (name: EventName, fn: (data: EventMap[EventName]) => void) => { listeners[name] = fn as never; return () => {}; } } as never,
    { flush: (apply) => apply(), timers: { set() { return 0; }, clear() {} }, front: { on: () => () => {} } });
  const ids = () => calendarWindow.peek()?.list.events.map((e) => e.id) ?? [];
  const slow = () => { const hold = Promise.withResolvers<unknown>(); return { call: (() => hold.promise) as unknown as LoadCall, hold }; };
  return { listeners, off, ids, slow };
}

test('E: a removal delivered during a refresh stays removed; so does the last action per id and a move out of range', async () => {
  const { listeners, off, ids, slow } = setup();
  const snapshot = answer([event('a'), event('b'), event('c')]);
  await loadDay(range, { call: (async () => snapshot) as unknown as LoadCall });
  assert.deepEqual(ids(), ['a', 'b', 'c']);
  const read = slow();
  const pending = loadDay(range, { call: read.call });
  listeners['calendar.removed']({ id: 'a' } as never);
  listeners['calendar.upserted'](event('b', { startAt: T0 + 30 * H, endAt: T0 + 31 * H }) as never);
  listeners['calendar.removed']({ id: 'c' } as never);
  listeners['calendar.upserted'](event('c', { title: 'back' }) as never);
  listeners['calendar.upserted'](event('d') as never);
  listeners['calendar.removed']({ id: 'd' } as never);
  assert.deepEqual(ids(), ['c']);
  read.hold.resolve(snapshot);
  await pending;
  assert.deepEqual(ids(), ['c'], 'a removed, b moved out of range, c upserted last, d removed last');
  off();
});

test('E: overlapping loads each keep the changes, and a failed refresh keeps what is shown', async () => {
  const { listeners, off, ids, slow } = setup();
  const snapshot = answer([event('a'), event('b')]);
  await loadDay(range, { call: (async () => snapshot) as unknown as LoadCall });
  const one = slow(), two = slow();
  const first = loadDay(range, { call: one.call });
  listeners['calendar.removed']({ id: 'a' } as never);
  const second = loadDay(range, { call: two.call });
  listeners['calendar.removed']({ id: 'b' } as never);
  two.hold.resolve(answer([event('b')])); // a newer read: the server no longer has a
  await second;
  assert.deepEqual(ids(), []);
  one.hold.resolve(snapshot);
  await first;
  assert.deepEqual(ids(), [], 'the older answer is not newest, so it is dropped');
  const failing = slow();
  const failed = loadDay(range, { call: failing.call });
  listeners['calendar.upserted'](event('e') as never);
  failing.hold.reject(new Error('down'));
  await failed;
  assert.deepEqual(ids(), ['e']);
  listeners['calendar.removed']({ id: 'e' } as never);
  assert.deepEqual(ids(), []);
  off();
});