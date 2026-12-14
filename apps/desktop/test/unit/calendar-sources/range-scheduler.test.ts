// When connected calendars are read (rebuild C step 2, engine-gaps slice 2), on a fake clock: every 2 minutes while the
// person's calendar is on screen and every 15 otherwise, one read for a burst of triggers, one after a write, backoff
// when the provider says slow down, another range read on its own without losing today's rows – and no agent path that
// reaches Google's REST API.
// Owns: checks of runtime/calendar/sources/{scheduler,index}.ts and of the person-only calendar methods. Never: the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { createCalendar, stopCalendar } from '../../../src/runtime/compose/calendar.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { RangeScheduler, type Polled, type ReadReason, type Throttled } from '../../../src/runtime/calendar/sources/scheduler.ts';
import type { CalendarSourcesImpl } from '../../../src/runtime/calendar/sources/index.ts';
import type { FetchFn } from '../../../src/runtime/calendar/sources/http.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { CalendarList } from '../../../src/shared/model/calendar.ts';
import { FakeTimers } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { answer, tick } from './fixture.ts';
import { person, setup, timed } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';

const MIN = 60_000;
const SEC = 1_000;

async function settle(): Promise<void> {
  for (let i = 0; i < 40; i++) await tick();
}

/** Lets fake time pass: every armed timer fires when its time has come (FakeTimers keeps only the delay). */
function passing(timers: FakeTimers, now: () => number, set: (at: number) => void): (ms: number) => Promise<void> {
  const due = new Map<number, number>(timers.pending.map((timer) => [timer.id, now() + timer.ms]));
  const arm = timers.set.bind(timers);
  timers.set = (fn, ms) => { const id = arm(fn, ms); due.set(id, now() + ms); return id; };
  return async (ms) => {
    const end = now() + ms;
    await settle();
    for (;;) {
      const next = timers.pending.filter((timer) => due.get(timer.id)! <= end).sort((a, b) => due.get(a.id)! - due.get(b.id)!)[0];
      if (!next) break;
      set(Math.max(now(), due.get(next.id)!));
      timers.clear(next.id);
      next.fn();
      await settle();
    }
    set(end);
  };
}

/** The scheduler alone: its sources and what the provider says are the test's. */
function bare(sources: Polled[] = [{ id: 'a', shown: true }]) {
  let clock = 1_000_000;
  const timers = new FakeTimers();
  const reads: Array<{ id: string; reason: ReadReason; at: number }> = [];
  const says: Array<Throttled | undefined> = [];
  const scheduler = new RangeScheduler({
    now: () => clock, timers, random: () => 0, sources: () => sources,
    read: async (id, reason) => { reads.push({ id, reason, at: clock }); return says.shift(); },
    settled: () => {},
  });
  const pass = passing(timers, () => clock, (at) => { clock = at; });
  return { scheduler, sources, reads, says, timers, pass, now: () => clock };
}

test('the cadence: 2 minutes while on screen, 15 otherwise or for a hidden calendar – one timer, one read for two views', async () => {
  const w = bare([{ id: 'a', shown: true }, { id: 'hidden', shown: false }]);
  w.scheduler.start();
  await w.pass(0);
  assert.deepEqual(w.reads.map((read) => read.id), ['a', 'hidden'], 'never read: now');
  w.reads.length = 0;
  await w.pass(15 * MIN - 1);
  assert.equal(w.reads.length, 0, 'in the background nothing before 15 minutes');
  await w.pass(1);
  assert.deepEqual(w.reads.map((read) => read.reason), ['background', 'background']);
  const window = {};
  const phone = {};
  assert.equal(w.scheduler.show(window, true), true);
  w.scheduler.show(phone, true);
  w.reads.length = 0;
  assert.ok(w.timers.pending.length <= 1, 'one timer however many views');
  await w.pass(2 * MIN - 1);
  assert.equal(w.reads.length, 0);
  await w.pass(1);
  assert.deepEqual(w.reads.map((read) => [read.id, read.reason]), [['a', 'visible']], 'two views, one read; the hidden calendar waits');
  await w.pass(10 * MIN);
  assert.equal(w.reads.filter((read) => read.id === 'a').length, 6);
  w.scheduler.show(window, false);
  w.scheduler.show(phone, false);
  w.reads.length = 0;
  await w.pass(14 * MIN);
  assert.equal(w.reads.filter((read) => read.id === 'a').length, 0, 'nobody looks: 15 minutes again');
  await w.pass(MIN);
  assert.equal(w.reads.filter((read) => read.id === 'a').length, 1);
  w.scheduler.stop();
  assert.equal(w.timers.pending.length, 0);
});

test('a burst of focus and wake is one read; changes made together share one read a second later', async () => {
  const w = bare();
  w.scheduler.start();
  await w.pass(5 * MIN);
  w.reads.length = 0;
  w.scheduler.front();
  w.scheduler.front();
  await w.pass(0);
  w.scheduler.front();
  await w.pass(0);
  assert.deepEqual(w.reads.map((read) => read.reason), ['focus']);
  await w.pass(MIN);
  w.reads.length = 0;
  const at = w.now();
  w.scheduler.wrote('a');
  w.scheduler.wrote('a');
  await w.pass(500);
  w.scheduler.wrote('a');
  await w.pass(MIN);
  assert.deepEqual(w.reads, [{ id: 'a', reason: 'post-write', at: at + SEC }]);
});

test('slow down: nothing is asked for as long as the provider says, then what was owed is read once', async () => {
  const w = bare();
  w.scheduler.start();
  w.says.push({ retryAfterMs: 10 * MIN });
  await w.pass(0);
  assert.equal(w.scheduler.backingOff('a'), true);
  w.reads.length = 0;
  w.scheduler.show({}, true);
  w.scheduler.front();
  w.scheduler.wrote('a');
  await w.scheduler.run('a', 'focus');
  await w.pass(10 * MIN - 1);
  assert.equal(w.reads.length, 0, 'no trigger gets through');
  await w.pass(1);
  assert.deepEqual(w.reads.map((read) => read.reason), ['post-write']);
  assert.equal(w.scheduler.backingOff('a'), false);
});

test('slow down without a time: 4, 8, 16, 32, then 60 minutes; a good read starts over', async () => {
  const w = bare();
  w.says.push({}, {}, {}, {}, {}, {}, undefined, {});
  w.scheduler.show({}, true); // on screen: without a backoff it would be every 2 minutes
  w.scheduler.start();
  await w.pass(200 * MIN);
  const gaps = w.reads.slice(1).map((read, index) => (read.at - w.reads[index].at) / MIN);
  assert.deepEqual(gaps.slice(0, 7), [4, 8, 16, 32, 60, 60, 2]);
  assert.equal(gaps[7], 4);
  w.scheduler.stop();
});

/** A connected Google calendar on the fake clock, and how often its events were asked for. */
async function google() {
  const made = await setup({ rangeSync: true });
  const { source } = await made.connect();
  const { w } = made;
  await settle();
  const pass = passing(w.timers, () => w.clock.now(), (at) => w.clock.set(at));
  const reads = () => made.google.calls.filter((call) => call.method === 'GET' && call.url.includes('/calendars/primary/events'));
  return { ...made, source, pass, reads };
}

const today = { from: vienna('2026-10-24'), to: vienna('2026-10-31') };

test('Google: every 2 minutes while the calendar is on screen, every 15 otherwise; one read when the app comes back', async () => {
  const { w, pass, reads } = await google();
  const view = {};
  person(w).view(view, today, true);
  let before = reads().length;
  await pass(10 * MIN);
  assert.equal(reads().length - before, 5);
  person(w).view(view, null, false);
  before = reads().length;
  await pass(30 * MIN);
  assert.equal(reads().length - before, 2);
  await pass(5 * MIN);
  before = reads().length;
  for (const listener of w.powerListeners) { listener('resume'); listener('unlock'); }
  person(w).view(view, today, true);
  person(w).view(view, today, true);
  await settle();
  assert.equal(reads().length - before, 1, 'wake, unlock and focus together');
});

test('Google: one read after a save; a 429 keeps the app away until Retry-After, the calendar says why', async () => {
  const { google: fake, w, source, pass, reads } = await google();
  await pass(MIN);
  let before = reads().length;
  const meeting = { title: 'Kickoff', startAt: vienna('2026-10-28', '14:00'), endAt: vienna('2026-10-28', '15:00') };
  const row = await person(w).put(HUMAN_ID, meeting);
  await person(w).put(HUMAN_ID, { ...meeting, title: 'Kick-off' }, { rowId: row.id });
  await pass(5 * SEC);
  assert.equal(reads().length - before, 1);
  const real = fake.fetch;
  let slow = true;
  const throttling: FetchFn = async (url, init) => (slow && url.includes('/calendars/primary/events') ? answer(429, '{}', { 'retry-after': '1800' }) : real(url, init));
  let asked = 0;
  (w.sources.googleClient.d as { fetch: FetchFn }).fetch = async (url, init) => { if (url.includes('/calendars/primary/events')) asked++; return throttling(url, init); };
  await pass(16 * MIN);
  assert.equal(asked, 1);
  assert.equal(w.sources.list(HUMAN_ID)[0].status, 'error');
  slow = false;
  person(w).view({}, today, true);
  await person(w).sync(source.id);
  await pass(20 * MIN);
  assert.equal(asked, 1, 'left alone for half an hour');
  before = asked;
  await pass(10 * MIN);
  assert.ok(asked > before);
  assert.equal(w.sources.list(HUMAN_ID)[0].status, 'ok');
});

test('Google: a past month on screen is read on its own, keeps today\'s rows and its token, and stays until nobody looks', async () => {
  const { google: fake, w, source, pass, reads } = await google();
  fake.put(timed('today', '2026-10-24', '10:00', '11:00'));
  fake.put(timed('spring', '2026-04-14', '10:00', '11:00'));
  const view = {};
  person(w).view(view, today, true);
  await pass(2 * MIN);
  const ids = () => w.eventRows(source.id).map((row) => String(row.external_id)).sort();
  assert.deepEqual(ids(), ['today'], 'April is before the usual window');
  const token = w.sourceRows()[0].sync_token;
  let before = reads().length;
  person(w).view(view, { from: vienna('2026-04-13'), to: vienna('2026-04-20') }, false);
  await settle();
  assert.equal(reads().length - before, 1);
  assert.ok(!reads().at(-1)!.url.includes('syncToken'), 'another range never uses the cursor');
  assert.deepEqual(ids(), ['spring', 'today']);
  assert.equal(w.sourceRows()[0].sync_token, token);
  before = reads().length;
  person(w).view(view, { from: vienna('2026-04-20'), to: vienna('2026-04-27') }, false);
  await settle();
  assert.equal(reads().length - before, 0, 'the same month is not asked twice');
  fake.expireTokens = true; // the usual window is read in full again
  await pass(2 * MIN);
  fake.expireTokens = false;
  assert.deepEqual(ids(), ['spring', 'today'], 'a full read of the usual window keeps the month on screen');
  person(w).view(view, null, false);
  fake.expireTokens = true;
  await pass(15 * MIN);
  assert.deepEqual(ids(), ['today'], 'no view shows April: the next full read lets it go');
});

test('nothing an agent can do reaches the person\'s Google calendar over REST', async () => {
  const { google: fake, w, source } = await google();
  fake.put(timed('invite', '2026-10-28', '10:00', '11:00'));
  w.clock.advance(MIN);
  await person(w).sync();
  const row = w.sources.rows.calendar.byExternal(source.id, 'invite')!;
  w.clock.advance(60 * MIN); // everything is old
  const before = fake.calls.length;
  await w.sources.sync();
  await w.sources.sync(source.id);
  assert.equal(await w.sources.freshen([HUMAN_ID]), undefined);
  assert.equal(await w.sources.refreshForWrite(source.id), false);
  const meeting = { title: 'Kickoff', startAt: vienna('2026-10-28', '14:00'), endAt: vienna('2026-10-28', '15:00') };
  const refused = { code: 'unavailable', message: /Calendar MCP/ };
  await assert.rejects(w.sources.putMeeting(HUMAN_ID, meeting), refused);
  await assert.rejects(w.sources.putMeeting(HUMAN_ID, meeting, { rowId: row.id }), refused);
  await assert.rejects(w.sources.removeMeeting(row.id), refused);
  await assert.rejects(w.sources.replyMeeting(row.id, 'accepted'), refused);
  const task = w.todo('Küche aufräumen');
  w.tasks.update(task.id, { at: vienna('2026-10-24', '15:00'), minutes: 30 }, HUMAN_ID);
  await w.calendar.add({ text: 'Lunch', startAt: vienna('2026-10-24', '12:00'), endAt: vienna('2026-10-24', '13:00'), kind: 'event' }, 'ag_mara');
  await settle();
  assert.equal(fake.calls.length, before, 'not one call to Google');
  person(w).saved();
  await settle();
  assert.ok(fake.calls.length > before, 'the person\'s own save takes the queued changes along');
});

test('the person\'s calendar methods refuse an agent\'s session; calendar.list leaves Google\'s rows out for it', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => { stopCalendar(f.services); f.cleanup(); });
  const decision = Symbol();
  f.services.settings.calendarRangeDecision = () => decision;
  createCalendar(f.services);
  const sources = f.services.calendarSources as CalendarSourcesImpl;
  sources.repo.insert({ id: 'cal_google', ownerId: HUMAN_ID, kind: 'google', label: 'robin', visible: true, writable: true, status: 'ok', createdAt: 1 });
  const base = { ownerId: HUMAN_ID, kind: 'event' as const, startAt: 10_000, endAt: 20_000, setBy: 'sync' as const, state: 'planned' as const, createdBy: 'system', rev: 0, createdAt: 1, updatedAt: 1 };
  sources.rows.calendar.insert({ ...base, id: 'cev_google', title: 'From Google', sourceId: 'cal_google', externalId: 'g1', readOnly: true });
  sources.rows.calendar.insert({ ...base, id: 'cev_own', title: 'Own', sourceId: 'local' });
  const phone: ClientScope = { kind: 'device', deviceId: 'dev_day', secure: true };
  const agent: ClientScope = { kind: 'owner' }; // runtime.json's token: what a script or an agent's shell holds
  const range = { from: 1_000, to: 30_000 };
  const ids = async (scope: ClientScope) => (await new TestClient(f.server, scope).call<CalendarList>('calendar.list', range)).events.map((event) => event.id).sort();
  assert.deepEqual(await ids(OWNER), ['cev_google', 'cev_own']);
  assert.deepEqual(await ids(phone), ['cev_google', 'cev_own']);
  assert.deepEqual(await ids(agent), ['cev_own']);
  for (const [method, params] of [['calendar.view', { visible: true, ...range }], ['calendar.sync', {}], ['calendar.person', { id: 'per_anna00000000', ...range }]] as const) {
    assert.equal((await new TestClient(f.server, agent).request(method, params)).error?.code, 'forbidden', method);
  }
  // Exercise the registered handler wrapper with both agent identities and security modes.
  for (const mode of ['trust', 'secure']) {
    Object.assign(f.services, { security: { current: () => ({ mode }) } });
    for (const scope of [agent, { kind: 'owner', agentId: 'ag_test' } as ClientScope]) {
      for (const [method, params] of [['calendar.view', { visible: true, ...range }], ['calendar.sync', {}], ['calendar.person', { id: 'per_anna00000000', ...range }]] as const) {
        assert.equal((await new TestClient(f.server, scope).request(method, params)).error?.code, 'forbidden', `${mode} ${method}`);
      }
    }
  }
  const window = new TestClient(f.server, OWNER);
  const plain = new TestClient(f.server, { ...phone, secure: false });
  assert.equal((await plain.request('calendar.view', { visible: true, ...range })).error?.code, 'forbidden');
  assert.equal((await new TestClient(f.server, agent).request('settings.update', { calendar: { rangeSync: true } })).error?.code, 'forbidden');
  assert.equal((await window.request('calendar.view', { visible: true, ...range })).error, undefined);
  assert.equal((await window.request('calendar.view', { visible: true })).error?.code, 'bad_request');
  const scheduler = (sources as unknown as { reads: { scheduler: RangeScheduler } }).reads.scheduler;
  assert.equal(scheduler.onScreen, true);
  window.detach();
  assert.equal(scheduler.onScreen, false, 'a closed connection takes its view with it');
});
