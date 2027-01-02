// The calendar's client data (src/ui/lib/day-store.ts, B-041 §6; the Tasks page 20.11.2026): local days and midnights
// in the day's zone (DST included), the next moment the day clock moves, loadDay gated by the session (no call it may
// not make), wireDay's one timeout and its calendar sync when the window comes to the front.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarEvent, CalendarList } from '../../../src/shared/model/calendar.ts';
import type { EventMap, EventName } from '../../../src/shared/api/events.ts';
import type { LoadCall } from '../../../src/ui/lib/load.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { calendarWindow, dayClock, dayRange, daySession, loadDay, localDate, nextMidnight, wireDay } from '../../../src/ui/lib/day-store.ts';
import type { DayEvents } from '../../../src/ui/lib/day-store.ts';

const TZ = 'Europe/Berlin';
const H = 3_600_000;
const D2410 = Date.UTC(2026, 9, 23, 22); // 2026-10-24 00:00 in Berlin (CEST, +2)

function event(id: string, patch: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id, ownerId: 'human', kind: 'todo', taskId: `ta_${id}`, startAt: D2410 + 9 * H, endAt: D2410 + 10 * H, sourceId: 'local', setBy: 'person',
    state: 'planned', createdBy: 'human', rev: 1, createdAt: 1, updatedAt: 1, ...patch,
  };
}

const list = (events: CalendarEvent[]): CalendarList => ({ events, tasks: [], tz: TZ, staleSources: [] });

test('local days in the day zone: the date, the next midnight across the DST change, a range of days', () => {
  assert.equal(localDate(D2410, TZ), '2026-10-24');
  assert.equal(localDate(D2410 - 1, TZ), '2026-10-23');
  assert.equal(nextMidnight(D2410 + 5 * H, TZ), D2410 + 24 * H);
  // 25 Oct 2026: Berlin goes back from +2 to +1, so that day has 25 hours.
  assert.equal(nextMidnight(D2410 + 24 * H + H, TZ), D2410 + 49 * H);
  assert.deepEqual(dayRange('2026-10-24', TZ), { from: D2410, to: D2410 + 24 * H });
  assert.deepEqual(dayRange('2026-10-24', TZ, 2), { from: D2410, to: D2410 + 49 * H });
});

function fakeCall(answers: Record<string, unknown>): { call: LoadCall; calls: Array<[string, unknown]> } {
  const calls: Array<[string, unknown]> = [];
  const call = (async (method: string, params?: unknown) => {
    calls.push([method, params]);
    if (!(method in answers)) throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
    return answers[method];
  }) as unknown as LoadCall;
  return { call, calls };
}

test('loadDay: nothing is asked for that the session does not allow; the owner gets the window', async () => {
  assert.equal(daySession, undefined, 'the shared client has no Electron admission, even with owner grants');
  session.value = null; // a phone before session.info: allowed nothing
  calendarWindow.value = null;
  const none = fakeCall({});
  await loadDay(undefined, { call: none.call, now: D2410 + 9 * H, tz: TZ });
  assert.deepEqual(none.calls, []);
  assert.equal(calendarWindow.value, null);

  session.value = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] } as unknown as typeof session.value;
  const owner = fakeCall({ 'calendar.list': list([event('a')]) });
  await loadDay(undefined, { call: owner.call, now: D2410 + 9 * H, tz: TZ });
  assert.deepEqual(owner.calls.find(([method]) => method === 'calendar.list')?.[1], { from: D2410, to: dayRange('2026-10-24', TZ, 7).to }, 'today and the next 6 days');
  assert.deepEqual(owner.calls.map(([method]) => method), ['calendar.list'], 'only the calendar');
  assert.deepEqual(calendarWindow.peek()?.list.events.map((entry) => entry.id), ['a']);

  const failing = fakeCall({}); // no calendar service yet ('unavailable'): what is shown stays
  const saved = calendarWindow.peek();
  await loadDay(undefined, { call: failing.call, now: D2410 + 9 * H });
  assert.equal(calendarWindow.peek(), saved, 'keep the shared window through an offline refresh');
  const week = dayRange('2026-10-26', TZ, 7);
  const view = fakeCall({ 'calendar.list': list([]) });
  await loadDay(week, { call: view.call, tz: 'Not/A_Zone' });
  await loadDay(undefined, { call: view.call }); // a reconnect
  assert.deepEqual(view.calls.filter(([method]) => method === 'calendar.list').map(([, params]) => params), [week, week], 'a reconnect loads the range the view showed');
  assert.deepEqual({ from: calendarWindow.peek()?.from, to: calendarWindow.peek()?.to, tz: calendarWindow.peek()?.list.tz }, { ...week, tz: TZ }, 'an unknown zone is ignored');
  session.value = null;
});

test('wireDay: events reach the window; one timeout, re-armed when the window changes', () => {
  const listeners = new Map<string, (data: unknown) => void>();
  const source: DayEvents = { on: <E extends EventName>(name: E, fn: (data: EventMap[E]) => void) => { listeners.set(name, fn as (data: unknown) => void); return () => listeners.delete(name); } };
  const armed: number[] = [];
  let cleared = 0;
  const now = D2410 + 8 * H;
  calendarWindow.value = { ...dayRange('2026-10-24', TZ), list: list([event('a')]) };
  const stop = wireDay(source, { now: () => now, flush: (apply) => apply(), timers: { set: (_fn, ms) => { armed.push(ms); return armed.length; }, clear: () => { cleared++; } } });
  try {
    assert.equal(dayClock.value, now);
    assert.deepEqual(armed, [H + 25], 'to the start of the next block');
    listeners.get('calendar.upserted')!(event('b', { startAt: D2410 + 8.5 * H, endAt: D2410 + 9 * H }));
    assert.deepEqual(calendarWindow.value?.list.events.map((entry) => entry.id), ['b', 'a']);
    assert.deepEqual(armed, [H + 25, 0.5 * H + 25], 're-armed: the new block starts sooner');
    assert.equal(cleared, 1, 'the earlier timeout is cleared – one at a time');
    listeners.get('calendar.removed')!({ id: 'b', ownerId: 'human' });
    assert.deepEqual(calendarWindow.value?.list.events.map((entry) => entry.id), ['a']);
  } finally {
    stop();
    calendarWindow.value = null;
  }
  assert.equal(listeners.size, 0, 'the disposer removes every listener');
});
