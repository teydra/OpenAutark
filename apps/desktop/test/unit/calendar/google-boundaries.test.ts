// Google's AI rule, the boundaries behind agent-view.ts (#713): every row, label and answer below is invented in code.
//   - agentRows fails closed: a row whose source is unknown, orphaned or of an unknown kind is the person's view only.
//   - a linked PC (peer) is never the person: calendar.ask 'list' and 'busy' carry no Google title or time, for any link kind,
//     and a peer's 'add' is never written into Google (mirrored()).
//   - the RPC and the tools: an agent's session does not change or remove a Google calendar and never gets its label
//     (the account's address) or its error text; the source-wide methods declare the accounts switch; an input flag
//     claiming to be the owner changes nothing.
// Owns: these assertions. Never: the network, a provider, real accounts or real calendars.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { CalendarList, CalendarSource } from '../../../src/shared/model/calendar.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agentMaySource, agentMustNotChange, agentRows, agentSource, AGENT_GOOGLE_CHANGE, GOOGLE_AGENT_LABEL } from '../../../src/runtime/calendar/agent-view.ts';
import { isPeerActor, peerActor } from '../../../src/runtime/calendar/rules.ts';
import { serveAsk } from '../../../src/runtime/calendar/linked.ts';
import { mirrored } from '../../../src/runtime/calendar/sources/google-events.ts';
import type { CalendarSourcesImpl } from '../../../src/runtime/calendar/sources/index.ts';
import { createCalendar, stopCalendar } from '../../../src/runtime/compose/calendar.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { record } from '../devices/sync-net.ts';
import { methodNeed } from '../security/declared.ts';
import { agent, ANNA } from './fixture.ts';

const DAY0 = Date.UTC(2026, 9, 28);
const at = (hour: number) => DAY0 + hour * 3_600_000;
const span = (hour: number) => ({ startAt: at(hour), endAt: at(hour + 1) });
const ADDRESS = 'invented.person@example.com';
const GOOGLE_TITLE = 'Invented Google dentist';
const GOOGLE_ERROR = `Sign-in for ${ADDRESS} expired`;

/** Four invented connected calendars and one row each (Google, Outlook, a link, and one of a kind this build does not know), plus the person's to-do. */
function world() {
  const f = rpcFixture({ table: createHandlerTable() });
  f.clock.set(at(8));
  f.org.add(agent('ag_mara', 'Mara', { template: 'secretary', mode: 'secretary' }));
  createCalendar(f.services);
  const s = f.services as RuntimeServices;
  const sources = s.calendarSources as CalendarSourcesImpl;
  for (const [id, kind, label] of [['cal_google', 'google', ADDRESS], ['cal_ms', 'microsoft', 'Invented Outlook'], ['cal_ics', 'ics', 'Invented holidays'], ['cal_odd', 'ics', 'Invented odd']] as const) {
    sources.repo.insert({ id, ownerId: HUMAN_ID, kind, label, visible: true, writable: kind !== 'ics', status: kind === 'google' ? 'reconnect' : 'ok', ...(kind === 'google' ? { error: GOOGLE_ERROR } : {}), lastSyncAt: at(8) - 3 * 86_400_000, createdAt: 1 });
  }
  f.db.run(`UPDATE calendar_sources SET kind = 'weird' WHERE id = 'cal_odd'`); // a kind a newer build wrote (the insert would refuse it)
  const base = { ownerId: HUMAN_ID, kind: 'event' as const, setBy: 'sync' as const, state: 'planned' as const, createdBy: 'system', rev: 0, createdAt: 1, updatedAt: 1 };
  const rows = [['cev_google', 'cal_google', GOOGLE_TITLE, 9], ['cev_ms', 'cal_ms', 'Invented Outlook row', 11], ['cev_ics', 'cal_ics', 'Invented link row', 12],
    ['cev_odd', 'cal_odd', 'Invented odd row', 14], ['cev_orphan', 'cal_gone', 'Invented orphan row', 15]] as const;
  for (const [id, sourceId, title, hour] of rows) sources.rows.calendar.insert({ ...base, ...span(hour), id, title, sourceId, externalId: `x_${id}` });
  const todo = f.tasks.create({ title: 'Invented own to-do', assigneeKind: 'human', createdBy: HUMAN_ID, at: at(13), minutes: 60 });
  return { f, s, sources, todo, range: { from: at(0), to: at(24) }, done: () => { stopCalendar(f.services); f.cleanup(); } };
}

test('agentRows fails closed: only the app\'s own rows and known non-Google calendars\' rows are an agent\'s', (t) => {
  const w = world();
  t.after(w.done);
  const own = w.s.calendar!.list(HUMAN_ID, w.range.from, w.range.to).events;
  assert.deepEqual(own.map((row) => row.id).sort(), ['cev_google', 'cev_ics', 'cev_ms', 'cev_odd', w.todo.id].sort(), 'the person\'s view: every row of a calendar that is there');
  const all = [...own, w.sources.rows.calendar.get('cev_orphan')!]; // a row whose source is gone (the list does not show it; a caller could still hold it)
  assert.equal(all.length, own.length + 1);
  assert.deepEqual(agentRows(w.s.db, all).map((row) => row.id).sort(), ['cev_ms', w.todo.id].sort(), 'Google, an unknown kind and a source that is not there stay out');
  assert.deepEqual([agentMaySource(w.s.db, 'cal_ms'), agentMaySource(w.s.db, 'cal_google'), agentMaySource(w.s.db, 'cal_odd'), agentMaySource(w.s.db, 'cal_gone'), agentMaySource(w.s.db, 'local')], [true, false, false, false, true]);
  // the sources cannot be read: the app's own rows only
  const broken = { all: () => { throw new Error('db down'); }, get: () => { throw new Error('db down'); }, run: () => { throw new Error('db down'); } } as unknown as Db;
  assert.deepEqual(agentRows(broken, all).map((row) => row.id), [w.todo.id]);
  assert.equal(agentMustNotChange(broken, 'cal_ms'), true, 'a change is refused when the sources cannot be read');
  // changing: Google and an unknown kind are the person's; a link is not; an id that names nothing is the service's "not found"
  assert.deepEqual(['cal_google', 'cal_odd', 'cal_ms', 'cal_ics', 'cal_gone'].map((id) => agentMustNotChange(w.s.db, id)), [true, true, false, true, false]);
});

test('an agent gets a Google calendar without its address or its error; a link and the person\'s own view keep theirs', (t) => {
  const w = world();
  t.after(w.done);
  const google = w.sources.repo.get('cal_google')!;
  const seen = agentSource({ kind: google.kind, label: google.label, error: google.error, id: google.id }) as { label: string; error?: string };
  assert.equal(seen.label, GOOGLE_AGENT_LABEL);
  assert.equal('error' in seen, false);
  assert.doesNotMatch(JSON.stringify(seen), new RegExp(ADDRESS));
  const odd = agentSource({ kind: 'weird' as CalendarSource['kind'], label: 'Invented odd' });
  assert.equal(odd.label, 'Unverified calendar', 'a kind that is not known is named like Google');
  assert.equal(agentSource({ kind: 'ics', label: 'Invented holidays' }).label, 'Unverified calendar');
});

test('a linked PC is never the person: no Google title or time in busy or list, for any link kind; its add stays out of Google', async (t) => {
  const w = world();
  t.after(w.done);
  const devices = new DevicesRepo(w.f.db);
  devices.upsert(record('dev_ceo', { name: 'Other-PC' }));
  devices.upsert(record('dev_emp', { name: 'Employee-PC', personId: ANNA }));
  for (const from of ['dev_ceo', 'dev_emp']) {
    for (const op of ['busy', 'list'] as const) {
      const answer = await serveAsk(w.s, { op, ...w.range }, from);
      const text = JSON.stringify(answer);
      assert.doesNotMatch(text, new RegExp(`${GOOGLE_TITLE}|${ADDRESS}|cev_google`), `${from} ${op}`);
      assert.ok(!answer.busy.some((one) => one.startAt === at(9)), `${from} ${op}: Google's time is not busy`);
      assert.ok(!answer.fixed.some((one) => one.startAt === at(9)));
      assert.ok(answer.busy.some((one) => one.startAt === at(11)), `${from} ${op}: another calendar's time still is`);
      assert.ok(!answer.busy.some((one) => one.startAt === at(12)), 'unverified ICS time stays out');
      // an unknown source and an unknown kind: nothing either
      assert.ok(!answer.busy.some((one) => one.startAt === at(14) || one.startAt === at(15)), `${from} ${op}: no unknown source`);
      if (op === 'list' && from === 'dev_ceo') {
        assert.deepEqual(answer.entries?.map((entry) => entry.title).sort(), ['Invented Outlook row', 'Invented own to-do'].sort());
      } else assert.equal(answer.entries, undefined, `${from} ${op}: no entries`);
    }
  }
  // the person's own page still reads Google from this PC (calendar.person is the owner's, refused to agents)
  const own = w.s.calendar!.list(HUMAN_ID, w.range.from, w.range.to).events.map((row) => row.title);
  assert.ok(own.includes(GOOGLE_TITLE), 'the local human view is unchanged');
  // a peer's add: made in the app's own calendar, tagged as a peer's, never mirrored into Google
  const added = await serveAsk(w.s, { op: 'add', title: 'Invented peer meeting', startAt: at(16), endAt: at(17) }, 'dev_ceo');
  const row = w.sources.rows.calendar.get(added.event!.id)!;
  assert.equal(row.createdBy, peerActor('dev_ceo'));
  assert.equal(isPeerActor(row.createdBy), true);
  assert.equal(mirrored(row), false, 'a peer\'s row is not written into Google');
  const mine = (await w.s.calendar!.add({ text: 'Invented own meeting', startAt: at(18), endAt: at(19), kind: 'event' }, HUMAN_ID)).event;
  assert.equal(mirrored(w.sources.rows.calendar.get(mine.id)!), true, 'the person\'s own row still is');
  assert.equal(mirrored({ sourceId: 'local', readOnly: false, createdBy: undefined as unknown as string }), false, 'a row with no known maker is not');
  assert.equal(mirrored({ sourceId: 'cal_google', readOnly: true, createdBy: HUMAN_ID }), false, 'a read row of Google is not written back');
});

test('over RPC an agent\'s session sees no Google label and changes no Google calendar; a person does', async (t) => {
  const w = world();
  t.after(w.done);
  const agents: ClientScope[] = [{ kind: 'owner' }, { kind: 'owner', agentId: 'ag_mara' }]; // runtime.json's token, an agent's own wf
  const person = new TestClient(w.f.server, OWNER);
  const phone = new TestClient(w.f.server, { kind: 'device', deviceId: 'dev_day', secure: true });
  for (const client of [person, phone]) {
    const list = await client.call<CalendarSource[]>('calendar.sources');
    assert.equal(list.find((one) => one.id === 'cal_google')?.label, ADDRESS, 'the person\'s own view keeps the label');
  }
  for (const scope of agents) {
    const client = new TestClient(w.f.server, scope);
    const list = await client.call<CalendarSource[]>('calendar.sources');
    const text = JSON.stringify(list);
    assert.doesNotMatch(text, new RegExp(`${ADDRESS}|${GOOGLE_ERROR}`), 'no address, no error text');
    assert.equal(list.find((one) => one.id === 'cal_google')?.label, GOOGLE_AGENT_LABEL);
    assert.equal(list.find((one) => one.id === 'cal_ics')?.label, 'Unverified calendar');
    assert.equal('lastSyncAt' in list.find((one) => one.id === 'cal_ics')!, false); // a link keeps its own label
    // staleness of Google is not said either (the list's staleSources)
    const view = await client.call<CalendarList>('calendar.list', w.range);
    assert.ok(!view.staleSources.includes('cal_ics'));
    assert.ok(!view.events.some((event) => event.id === 'cev_ics'));
    assert.ok(!view.staleSources.includes('cal_google') && !view.staleSources.includes('cal_odd') && !view.staleSources.includes('cal_gone'));
    // a change or a removal of a Google calendar (or an unknown kind): refused, nothing changed – also with an input flag claiming to be the owner
    for (const [method, params] of [['calendar.updateSource', { id: 'cal_google', label: 'Invented rename' }], ['calendar.updateSource', { id: 'cal_odd', visible: false }],
      ['calendar.removeSource', { id: 'cal_google' }], ['calendar.removeSource', { id: 'cal_odd' }]] as const) {
      const refused = await client.request(method, params);
      assert.equal(refused.error?.code, 'forbidden', `${JSON.stringify(scope)} ${method} ${JSON.stringify(params)}`);
      assert.equal(refused.error?.message, AGENT_GOOGLE_CHANGE, 'it is this gate that refuses, not another');
    }
    const control = await client.request('calendar.updateSource', { id: 'cal_ics', label: 'Invented link renamed' }); // a link is not Google: this gate lets it pass
    assert.equal(control.error?.message, AGENT_GOOGLE_CHANGE);
    for (const flag of [{ person: true }, { role: 'ceo' }, { owner: true }, { human: true }]) {
      const refused = await client.request('calendar.updateSource', { id: 'cal_google', label: 'Invented rename', ...flag });
      assert.ok(refused.error && refused.error.code !== undefined, `a flag changes nothing: ${JSON.stringify(flag)}`);
      assert.equal(w.sources.repo.get('cal_google')?.label, ADDRESS);
    }
  }
  assert.equal(w.sources.repo.get('cal_google')?.label, ADDRESS, 'the label is as it was');
  assert.ok(w.sources.repo.get('cal_odd') && w.sources.repo.get('cal_google'), 'nothing was removed');
  // the person's own session does change it
  const renamed = await person.call<CalendarSource>('calendar.updateSource', { id: 'cal_google', label: 'Invented Personal Google' });
  assert.equal(renamed.label, 'Invented Personal Google');
});

test('the source-wide calendar methods declare the accounts switch, like connecting a Google or Outlook calendar', () => {
  const needs = ['calendar.addIcs', 'calendar.updateSource', 'calendar.removeSource', 'calendar.connectGoogle', 'calendar.connectMicrosoft', 'calendar.addCaldav'];
  for (const method of needs) assert.deepEqual(methodNeed(method, {}), { kind: 'switch', capability: 'accounts' }, method);
  assert.deepEqual(methodNeed('calendar.sources', {}), { kind: 'open' }, 'reading them stays open (without labels of Google)');
  const connect = calendarTools.find((tool) => tool.name === 'calendar.connect')!;
  assert.deepEqual(connect.needs, { gate: 'accounts' });
});

test('the agent tool calendar.connect shows no Google address or error and does not remove or re-point a Google calendar', async (t) => {
  const w = world();
  t.after(w.done);
  const run = async (args: Record<string, unknown>) => {
    const tool = calendarTools.find((item) => item.name === 'calendar.connect')!;
    const ctx = { agent: w.f.org.get('ag_mara')!, runId: 'run_1', mode: 'secretary', services: w.s, signal: new AbortController().signal, status: () => {} } as ToolContext;
    const out = await tool.run(args as never, ctx);
    return { error: out.isError === true, text: (out.content[0] as { text: string }).text };
  };
  const listed = await run({ action: 'list' });
  assert.equal(listed.error, false, listed.text);
  assert.doesNotMatch(listed.text, new RegExp(`${ADDRESS}|${GOOGLE_ERROR}`));
  assert.match(listed.text, new RegExp(GOOGLE_AGENT_LABEL));
  assert.doesNotMatch(listed.text, /Invented holidays/);
  const removed = await run({ action: 'remove', sourceId: 'cal_google' });
  assert.equal(removed.error, true);
  assert.equal(removed.text, AGENT_GOOGLE_CHANGE);
  const removedOdd = await run({ action: 'remove', sourceId: 'cal_odd' });
  assert.equal(removedOdd.error, true);
  const writer = await run({ action: 'writer', sourceId: 'cal_google', pc: 'this' });
  assert.equal(writer.error, true);
  assert.equal(writer.text, AGENT_GOOGLE_CHANGE);
  assert.ok(w.sources.repo.get('cal_google') && w.sources.repo.get('cal_odd'), 'nothing was removed');
  // the agent's list of events: the stale note says nothing about Google (its sync is stale since 3 days)
  const events = await run({ action: 'list' });
  assert.doesNotMatch(events.text, /Invented Google dentist/);
});
