// Google's AI rule (rebuild C): one Google row, one Microsoft row and one of the person's to-dos in the store, then every
// way the calendar's rows reach an agent is walked – calendar.list, move and remove over RPC, the pushed events, the
// agent tools (entries, free gaps, busy times, calendar.meeting), a linked PC's busy question, the service's busy times
// and the live block. The Google row never appears, the other two do; the person's own sessions still get all three.
// Owns: these assertions (calendar/agent-view.ts agentRows and its callers). Never: the network or a provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { CalendarEvent, CalendarList } from '../../../src/shared/model/calendar.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { createCalendar, stopCalendar } from '../../../src/runtime/compose/calendar.ts';
import { serveAsk } from '../../../src/runtime/calendar/linked.ts';
import type { CalendarSourcesImpl } from '../../../src/runtime/calendar/sources/index.ts';
import { calendarSection } from '../../../src/runtime/context/calendar.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';
import { OWNER, TestClient, rpcFixture, settle } from '../rpc/s1-helpers.ts';
import { record } from '../devices/sync-net.ts';
import { agent, ANNA } from './fixture.ts';

const DAY0 = Date.UTC(2026, 9, 28);
const at = (hour: number) => DAY0 + hour * 3_600_000;
const span = (hour: number) => ({ startAt: at(hour), endAt: at(hour + 1) });

test('a Google row reaches no agent by any path; another calendar\'s row and the person\'s to-do do', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => { stopCalendar(f.services); f.cleanup(); });
  f.clock.set(at(8));
  f.org.add(agent('ag_mara', 'Mara', { template: 'secretary', mode: 'secretary' }));
  createCalendar(f.services);
  const s = f.services as RuntimeServices;
  const sources = s.calendarSources as CalendarSourcesImpl;
  for (const [id, kind] of [['cal_google', 'google'], ['cal_ms', 'microsoft']] as const) {
    sources.repo.insert({ id, ownerId: HUMAN_ID, kind, label: id, visible: true, writable: true, status: 'ok', lastSyncAt: at(8), createdAt: 1 });
  }
  const base = { ownerId: HUMAN_ID, kind: 'event' as const, setBy: 'sync' as const, state: 'planned' as const, createdBy: 'system', rev: 0, createdAt: 1, updatedAt: 1 };
  sources.rows.calendar.insert({ ...base, ...span(9), id: 'cev_google', title: 'From Google', sourceId: 'cal_google', externalId: 'g1' });
  sources.rows.calendar.insert({ ...base, ...span(11), id: 'cev_ms', title: 'From Outlook', sourceId: 'cal_ms', externalId: 'm1' });
  const todo = f.tasks.create({ title: 'Own to-do', assigneeKind: 'human', createdBy: HUMAN_ID, at: at(13), minutes: 60 });
  const range = { from: at(0), to: at(24) };
  const OPEN = ['cev_ms', todo.id].sort();
  const ALL = ['cev_google', ...OPEN].sort();

  const person: ClientScope[] = [OWNER, { kind: 'device', deviceId: 'dev_day', secure: true }];
  const agents: ClientScope[] = [{ kind: 'owner' }, { kind: 'owner', agentId: 'ag_mara' }]; // runtime.json's token, an agent's own wf
  const clients = [...person, ...agents].map((scope) => new TestClient(f.server, scope));
  for (const client of clients) await client.call('events.subscribe', { topics: ['tasks'] });
  const [mine, agentOnes] = [clients.slice(0, person.length), clients.slice(person.length)];

  // calendar.list
  const ids = async (client: TestClient) => (await client.call<CalendarList>('calendar.list', range)).events.map((row) => row.id).sort();
  for (const client of mine) assert.deepEqual(await ids(client), ALL);
  for (const client of agentOnes) assert.deepEqual(await ids(client), OPEN);

  // the pushed events: a source's rows announced, a to-do's new time
  for (const id of ['cal_google', 'cal_ms']) sources.rows.announce(sources.repo.get(id)!, true);
  f.tasks.update(todo.id, { at: at(13), minutes: 60, title: 'Own to-do' }, HUMAN_ID);
  await settle();
  const heard = (client: TestClient) => [...new Set(client.events('calendar.upserted').map((frame) => (frame.data as CalendarEvent).id))].sort();
  for (const client of mine) assert.deepEqual(heard(client), ALL);
  for (const client of agentOnes) {
    assert.deepEqual(heard(client), OPEN);
    assert.doesNotMatch(JSON.stringify(client.events()), /From Google/);
  }

  // a change would answer with the row: there is none for an agent
  for (const client of agentOnes) {
    assert.equal((await client.request('calendar.move', { id: 'cev_google', ...span(15), rev: 0 })).error?.code, 'not_found');
    assert.equal((await client.request('calendar.remove', { id: 'cev_google' })).error?.code, 'not_found');
    assert.equal((await client.request('calendar.person', { id: ANNA, ...range })).error?.code, 'forbidden');
  }
  assert.equal(sources.rows.calendar.get('cev_google')?.startAt, at(9), 'the row is as it was');

  // the agent tools: the person's own turn (entries, free gaps) and a chat a colleague reads along (busy only)
  const run = async (name: string, args: Record<string, unknown>, conversationId?: string) => {
    const tool = calendarTools.find((item) => item.name === name)!;
    const ctx = { agent: f.org.get('ag_mara')!, runId: 'run_1', mode: 'secretary', services: s, signal: new AbortController().signal, status: () => {}, conversationId } as ToolContext;
    const out = await tool.run(args as never, ctx);
    return { error: out.isError === true, text: (out.content[0] as { text: string }).text };
  };
  const day = { from: '2026-10-28', to: '2026-10-28' };
  const own = await run('calendar.list', { ...day, minutes: 60 });
  assert.equal(own.error, false, own.text);
  assert.doesNotMatch(own.text, /From Google|cev_google/);
  assert.match(own.text, /From Outlook/);
  assert.match(own.text, /Own to-do/);
  const free = (JSON.parse(own.text) as { free: Array<{ free: Array<{ start: string; end: string }> }> }).free[0].free;
  assert.ok(free.some((gap) => Date.parse(gap.start) <= at(9) && Date.parse(gap.end) >= at(10)), 'Google\'s time takes no gap');
  assert.ok(!free.some((gap) => Date.parse(gap.start) < at(12) && Date.parse(gap.end) > at(11)), 'Outlook\'s does');
  const shared = f.chats.create({ agentIds: ['ag_mara'], createdBy: HUMAN_ID });
  f.db.run(`INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, ?, 'human', 1)`, [shared.id, ANNA]);
  const busy = await run('calendar.list', day, shared.id);
  const starts = (JSON.parse(busy.text) as { members: Array<{ busy: Array<{ start: string }> }> }).members[0].busy.map((line) => Date.parse(line.start));
  assert.deepEqual(starts, [at(11), at(13)]);
  for (const args of [{ action: 'change', title: 'x' }, { action: 'cancel' }, { action: 'answer', answer: 'accepted' }]) {
    const refused = await run('calendar.meeting', { ...args, id: 'cev_google' });
    assert.equal(refused.error, true);
    assert.match(refused.text, /^No calendar entry with this id/);
  }

  // a linked PC asking for its agents (busy), and for the person's page (list): never the person (#716 gives no signed-in one), so no Google row
  new DevicesRepo(f.db).upsert(record('dev_a', { name: 'Other-PC' }));
  const asked = await serveAsk(s, { op: 'busy', ...range }, 'dev_a');
  assert.deepEqual(asked.busy.map((one) => one.startAt), [at(11), at(13)]);
  assert.deepEqual(asked.fixed.map((one) => one.startAt).filter((start) => start === at(9)), []);
  assert.equal(asked.entries, undefined);
  const page = await serveAsk(s, { op: 'list', ...range }, 'dev_a');
  assert.deepEqual(page.entries?.map((entry) => entry.title), ['From Outlook', 'Own to-do']);
  assert.doesNotMatch(JSON.stringify(page), /From Google/);
  assert.deepEqual(page.busy.map((one) => one.startAt), [at(11), at(13)]);

  // the service's busy times, and the live block (the agent's own notes only)
  assert.deepEqual(s.calendar!.busy(HUMAN_ID, range.from, range.to).map((one) => one.startAt), [at(11), at(13)]);
  assert.doesNotMatch(calendarSection(s, 'ag_mara', 'UTC'), /From Google/);
});
