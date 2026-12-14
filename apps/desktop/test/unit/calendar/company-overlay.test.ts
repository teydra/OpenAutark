import assert from 'node:assert/strict';
import { test } from 'node:test';
import { companyOverlay, type CompanyFact, type VerifiedCompanyProjection } from '../../../src/runtime/calendar/company-overlay.ts';
import { companyLayer, companyPlacement } from '../../../src/ui/tasks/company-layer.ts';
import type { CompanyDay } from '../../../src/shared/model/company-calendar.ts';

const date = '2032-03-28';
const dates = [date, '2032-03-29'];
const request = { enabled: true, dates };
const midnight = Date.parse('2032-03-28T00:00:00+01:00');
const due = Date.parse('2032-03-28T14:37:00+02:00');
const next = Date.parse('2032-03-29T00:00:00+02:00');
function fixture(...rows: CompanyFact[]): VerifiedCompanyProjection {
  return { zone: 'Europe/Vienna', refs: Object.keys(rows), authorize: ref => () => rows[Number(ref)] };
}

test('off never opens a projection, denied viewer gets no data', () => {
  for (const enabled of [undefined, false]) {
    assert.deepEqual(companyOverlay({ dates, enabled }, () => assert.fail()), []);
  }
  assert.deepEqual(companyOverlay(request, () => undefined), []);
});

test('authorization precedes field access, including for private quests and hidden sources', () => {
  const denied = ['personal', 'user', 'provider', 'hidden', 'private quest', 'unknown'];
  const checked: string[] = [];
  const rows = companyOverlay(request, () => ({
    zone: 'Europe/Vienna', refs: [...denied, 'shared'],
    authorize(ref) {
      checked.push(ref);
      if (denied.includes(ref)) return undefined;
      return () => ({ kind: 'event', startAt: due, endAt: next, title: 'Paper lab', allDay: false,
        get notes(): never { return assert.fail(); } });
    },
  }));
  assert.deepEqual(checked, [...denied, 'shared']);
  assert.deepEqual(rows, [
    { date, finished: 0, marks: [{ kind: 'event', startAt: due, endAt: next, title: 'Paper lab', allDay: false }] },
    { date: dates[1], finished: 0, marks: [] },
  ]);
});

test('external at preserves date-only, timed midnight and exact time across DST', () => {
  const work = { kind: 'work', external: true, at: midnight } as const;
  const [day] = companyOverlay(request, () => fixture(
    { ...work, id: 'a', title: 'Proof' },
    { ...work, id: 'b', title: 'Ink', minutes: 1 },
    { ...work, id: 'c', title: 'Seal', at: due },
    { ...work, id: 'd', external: false, get title(): never { return assert.fail(); } },
  ));
  assert.deepEqual(day.marks, [
    { kind: 'deadline', title: 'Proof', allDay: true },
    { kind: 'deadline', title: 'Ink', allDay: false, at: midnight },
    { kind: 'deadline', title: 'Seal', allDay: false, at: due },
  ]);
});

test('one count per local day, results only on expansion, grouped by quest identity', () => {
  let reads = 0;
  const work = { kind: 'work', title: 'Press', external: false, completedAt: due } as const;
  const quest = { id: 'q', title: 'Edition' };
  const first = { ...work, id: 'a', quest, get result() { reads++; return 'Proof\n approved'; } };
  const open = () => fixture(first, first, { ...work, id: 'b', quest, result: 'Printed' },
    { ...work, id: 'c', quest: { ...quest, id: 'other' }, result: 'Bound' },
    { ...work, id: 'd', completedAt: next, get result(): never { return assert.fail(); } });
  assert.deepEqual(companyOverlay(request, open), [
    { date, marks: [], finished: 3 }, { date: dates[1], marks: [], finished: 1 },
  ]);
  assert.equal(reads, 0);
  const expanded = companyOverlay({ ...request, expandedDate: date }, open);
  assert.deepEqual(expanded[0].groups, [
    { quest: 'Edition', results: ['Proof approved', 'Printed'] },
    { quest: 'Edition', results: ['Bound'] },
  ]);
  assert.equal(reads, 1);
  assert.equal(expanded[1].groups, undefined);
});

test('default off, source refresh and reset evict data and reject stale responses', async () => {
  const pending: Array<(days: CompanyDay[]) => void> = [];
  let visible: CompanyDay[] = [];
  const layer = companyLayer(() => new Promise(resolve => pending.push(resolve)), days => { visible = days; });
  const old = [{ date, marks: [], finished: 1 }];
  assert.equal(layer.enabled, false);
  await layer.refresh(dates);
  assert.equal(pending.length, 0);
  const initial = layer.optIn(dates);
  pending[0](old);
  await initial;
  assert.deepEqual(visible, old);
  const expand = layer.refresh(dates, date);
  assert.deepEqual(visible, []);
  const changed = layer.refresh(dates);
  pending[1](old);
  await expand;
  assert.deepEqual(visible, []);
  layer.reset();
  pending[2](old);
  await changed;
  assert.deepEqual(visible, []);
  assert.equal(layer.enabled, false);
});

test('switching off or replacing the source cancels deferred reads before a snapshot opens', async () => {
  const opened: string[] = [];
  let visible: CompanyDay[] = [];
  const layer = companyLayer(async (window, signal) => {
    await Promise.resolve();
    signal.throwIfAborted();
    return companyOverlay(window, () => {
      opened.push(...window.dates);
      return fixture();
    });
  }, days => { visible = days; });
  const off = layer.optIn([date]);
  layer.reset();
  await off;
  assert.deepEqual(opened, []);
  const superseded = layer.optIn([date]);
  const current = layer.refresh([dates[1]]);
  await Promise.all([superseded, current]);
  assert.deepEqual(opened, [dates[1]]);
  assert.deepEqual(visible, [{ date: dates[1], marks: [], finished: 0 }]);
});

test('read-only placements hide disabled rows and clip overnight events to each day', () => {
  const zone = 'Europe/Vienna';
  const [first, second] = companyOverlay(request, () => fixture(
    { kind: 'work', external: true, id: 'a', title: 'Send', at: due },
    { kind: 'work', external: true, id: 'b', title: 'Wrap', at: midnight },
    { kind: 'event', title: 'Open studio', allDay: true, startAt: midnight, endAt: next },
    { kind: 'event', title: 'Print run', allDay: false, startAt: due, endAt: next + 60_000 },
  ));
  assert.deepEqual(companyPlacement(false, first, zone), { allDay: [], deadlines: [], events: [] });
  assert.deepEqual(companyPlacement(true, first, zone), {
    allDay: ['⚑ Wrap', 'Open studio'],
    deadlines: [{ label: '⚑ Send', minute: 877 }],
    events: [{ label: 'Print run', span: { start: 877, end: 1440 } }],
  });
  assert.deepEqual(companyPlacement(true, second, zone), {
    allDay: [], deadlines: [], events: [{ label: 'Print run', span: { start: 0, end: 1 } }],
  });
});
