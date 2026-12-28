// A page of <data>/pages calls over its own connection (protocol.ts RpcRequest `page`, rpc/server.ts) and has the calls and
// events of security/page-calls.ts, in both modes: every other method of the whole table is refused, so one added later is
// too, and what is said, written, answered or decided here never comes from a page. Its topics and events are its own: the
// window's stay as they are, and a task that waits for another program's call shows a page no token.
// Owns: these rules over the real server and table. Never: the frame and its bridge (test/ui/pages-window.test.mjs).
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCalendar, stopCalendar } from '../../../src/runtime/compose/calendar.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { forPage, PAGES_HEAR, PAGES_MAY, pageView } from '../../../src/runtime/security/page-calls.ts';
import { checkCall, isPersonScope, isTrustAgent, trustsCaller } from '../../../src/runtime/security/rpc-guard.ts';
import { createSecurity } from '../../../src/runtime/security/service.ts';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';
import { securityDefaults, type SecurityMode } from '../../../src/shared/model/security-settings.ts';
import { securityOf, type SettingsPatch } from '../../../src/shared/model/system.ts';
import { scopeDenial, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { ClientScope, RpcEvent, RpcResponse } from '../../../src/shared/api/protocol.ts';
import { agent } from '../chat/harness.ts';
import { TestClient, rpcFixture, settle } from './s1-helpers.ts';

const WINDOW: ClientScope = { kind: 'owner', desktop: true, person: true };
const PAGE: ClientScope = { kind: 'owner', guest: true, page: true };
const HOUR = 3_600_000;

function rig(t: TestContext, mode: SecurityMode = 'secure') {
  const table = createHandlerTable();
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.services.settings.update({ security: securityDefaults(mode) } as SettingsPatch);
  Object.assign(f.services, { security: createSecurity(() => f.services) });
  return { ...f, table };
}

/** A chat with a line of the person and an agent's question, a to-do of the person and an agent's task. */
function filled(t: TestContext) {
  const f = rig(t, 'trust');
  Object.assign(f.services, { host: { app: { dataDir: f.paths.data } } }); // the window's calendar looks at this PC's companies
  createCalendar(f.services);
  t.after(() => stopCalendar(f.services));
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ title: 'Garden', agentIds: ['ag_ava'], createdBy: 'human' });
  const line = f.chats.send({ conversationId: chat.id, body: 'Plant the beans', authorId: 'human', authorKind: 'human' });
  const body = 'Need your OK:\n```ui\n{"type":"approve","id":"seeds","action":"Order the seeds","why":"They have to be in the ground by May."}\n```';
  const ask = f.chats.postAgentMessage(chat.id, 'ag_ava', 'run_1', { body, state: 'final' });
  f.tasks.ingestBlocks(ask, uiBlocksOf(body).map(({ block }) => block));
  const todo = f.tasks.create({ title: 'Buy soil', assigneeKind: 'human', assigneeId: 'human', createdBy: 'ag_ava' });
  const work = f.tasks.create({ title: 'Draw the plan', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human' });
  return { ...f, chat, line, ask, todo, work, window: new TestClient(f.server, WINDOW) };
}
type Filled = ReturnType<typeof filled>;

let nextId = 10_000;
/** One call of a page over this client's connection. */
function pageRequest(client: TestClient, method: string, params?: unknown): Promise<RpcResponse> {
  const id = nextId++;
  return new Promise((resolve) => {
    const off = client.raw.onFrame((frame) => {
      const response = frame as RpcResponse;
      if (response.id === id && !('event' in response)) { off(); resolve(response); }
    });
    client.raw.send({ id, method, ...(params === undefined ? {} : { params }), page: true });
  });
}
const heard = (client: TestClient, page: boolean, name?: string): RpcEvent[] => client.events(name).filter((frame) => (frame.page === true) === page);

test('a page is nobody: not the person, no agent, no trusted caller', (t) => {
  const f = rig(t, 'trust');
  const ctx = { scope: PAGE, services: f.services };
  assert.equal(isPersonScope(PAGE), false);
  assert.equal(isTrustAgent(ctx), false);
  assert.equal(trustsCaller(ctx), false);
});

for (const mode of ['secure', 'trust'] as const) {
  test(`${mode}: a page has the calls of its list and no other, over the whole table`, async (t) => {
    const f = rig(t, mode);
    const ctx = { scope: PAGE, services: f.services, signal: new AbortController().signal } as Pick<HandlerContext, 'scope' | 'services' | 'signal'>;
    let refused = 0;
    for (const method of f.table.methods()) {
      const need = f.table.needOf(method)!;
      if (PAGES_MAY.has(method)) { await checkCall(method, need, {}, ctx); continue; }
      refused++;
      await assert.rejects(checkCall(method, need, {}, ctx), (error: { code?: string }) => error.code === 'forbidden', method);
    }
    assert.ok(refused > 300, `most of the table is not a page's (${refused})`);
    for (const method of PAGES_MAY) assert.equal(f.table.needOf(method), 'open', `${method} is in the table and open`);
  });

  test(`${mode}: what another company's or a device's runtime calls here, and taking a company off this PC, are no page's`, async (t) => {
    const f = rig(t, mode);
    const window = new TestClient(f.server, WINDOW);
    const ticket = { ticket: 't', folder: 'f' };
    for (const [method, params] of [
      ['companies.remove', { id: 'co_1' }], ['companies.leave', { id: 'co_1' }],
      ['companies.tool', { agentId: 'ag_1', company: 'x', name: 'files.read', args: {} }],
      ['profiles.takePhone', ticket], ['profiles.markPhone', ticket], ['profiles.takePc', ticket], ['profiles.linkPc', ticket], ['profiles.repeatPc', ticket],
      ['profiles.followPc', ticket], ['profiles.takeFollow', { ...ticket, device: {} }], ['profiles.standing', ticket],
      ['profiles.linkPhone', ticket], ['profiles.linkLater', ticket], ['remote.qr', undefined],
    ] as const) {
      const need = f.table.needOf(method);
      assert.ok(need, `${method} is in the table`);
      await assert.rejects(checkCall(method, need, params, { scope: PAGE, services: f.services, signal: new AbortController().signal }), /page/, method);
      const { error } = await pageRequest(window, method, params);
      assert.ok(error && ['forbidden', 'bad_request'].includes(error.code), `${method}: ${error?.code}`);
    }
  });

  test(`${mode}: the security mode, its texts and its answers stay the person's`, async (t) => {
    const f = rig(t, mode);
    const window = new TestClient(f.server, WINDOW);
    const other: SecurityMode = mode === 'trust' ? 'secure' : 'trust';
    for (const [method, params] of [
      ['settings.update', { security: { mode: other } }], ['security.saveTopic', { mode: 'trust', topic: 'money', text: 'x' }],
      ['security.answer', { id: 'apr_1', answer: 'once' }], ['secrets.export', { ids: ['sec_1'] }],
    ] as const) assert.equal((await pageRequest(window, method, params)).error?.code, 'forbidden', method);
    assert.equal(securityOf(f.services.settings.get()).mode, mode);
    assert.equal((await window.request('settings.update', { security: { mode: other } })).error, undefined, 'the window itself still may');
    assert.equal(securityOf(f.services.settings.get()).mode, other);
  });

  test(`${mode}: a page reads, and a call it has not is refused with the way to go on`, async (t) => {
    const f = rig(t, mode);
    const window = new TestClient(f.server, WINDOW);
    f.tasks.create({ title: 'Water the plants', assigneeKind: 'human', assigneeId: 'human', createdBy: 'human' });
    const tasks = await pageRequest(window, 'tasks.list');
    assert.deepEqual((tasks.result as Array<{ title: string }>).map(({ title }) => title), ['Water the plants']);
    for (const method of ['todos.list', 'agents.list', 'system.info', 'pages.list']) {
      assert.equal((await pageRequest(window, method)).error, undefined, method);
    }
    for (const [method, params] of [['settings.get', undefined], ['settings.update', { profile: { name: 'Ada' } }]] as const) {
      const { error } = await pageRequest(window, method, params);
      assert.equal(error?.code, 'forbidden', method);
      assert.ok(error!.message.startsWith(`${method} is not one of the calls a page has: rpc.methods marks those`), error!.message);
    }
  });
}

test('every call of the list answers a page and changes nothing', async (t) => {
  const f = filled(t);
  const file = 'a'.repeat(64); // none is stored: a page hears "not found", like the window
  const params: Record<string, unknown> = {
    'events.subscribe': { topics: ['tasks', `chat:${f.chat.id}`] }, 'events.unsubscribe': { topics: ['tasks'] },
    'agents.get': { id: 'ag_ava' }, 'agents.runs': { id: 'ag_ava' }, 'tasks.get': { id: f.todo.id },
    'messages.list': { conversationId: f.chat.id }, 'chats.search': { text: 'beans' },
    'calendar.list': { from: f.clock.now(), to: f.clock.now() + HOUR },
    'files.get': { id: file }, 'files.read': { id: file }, 'files.piece': { id: file, offset: 0 }, 'media.thumb': { fileId: file },
  };
  const changes = () => f.db.get<{ n: number }>('SELECT total_changes() AS n')!.n;
  await settle();
  const before = changes();
  const refused: string[] = [];
  for (const method of PAGES_MAY) {
    const { error } = await pageRequest(f.window, method, params[method]);
    if (error && ['forbidden', 'bad_request'].includes(error.code)) refused.push(`${method}: ${error.message}`);
  }
  await settle();
  assert.deepEqual(refused, []);
  assert.equal(changes(), before, 'no row was written');
  const found = await pageRequest(f.window, 'chats.search', { text: 'beans' });
  assert.deepEqual((found.result as Array<{ message: { id: string } }>).map(({ message }) => message.id), [f.line.id]);
});

test('rpc.methods and session.info tell a page what it has', async (t) => {
  const f = rig(t);
  const window = new TestClient(f.server, WINDOW);
  const rows = (await pageRequest(window, 'rpc.methods')).result as { methods: Array<{ name: string; page?: true }> };
  assert.deepEqual(rows.methods.filter(({ page }) => page).map(({ name }) => name).sort(), [...PAGES_MAY].sort());
  const session = (await pageRequest(window, 'session.info')).result as { allowedMethods: string[] };
  assert.deepEqual([...session.allowedMethods].sort(), [...PAGES_MAY].sort());
  assert.ok((await window.call<{ allowedMethods: string[] }>('session.info')).allowedMethods.length > 300, 'the window has all of them');
});

/** What the person says, writes, answers or decides: each call with what it needs to go through. */
const THE_PERSONS: Array<[method: string, params: (f: Filled) => unknown]> = [
  ['messages.send', (f) => ({ conversationId: f.chat.id, body: 'Order them' })],
  ['messages.edit', (f) => ({ id: f.line.id, body: 'Plant the peas' })],
  ['messages.delete', (f) => ({ id: f.line.id })],
  ['chats.create', () => ({ title: 'Order', agentIds: ['ag_ava'], firstMessage: 'Order the seeds' })],
  ['chats.update', (f) => ({ id: f.chat.id, title: 'Yard' })],
  ['blocks.answer', (f) => ({ messageId: f.ask.id, blockIndex: 0, answer: { approved: true } })],
  ['notes.save', (f) => ({ conversationId: f.chat.id, text: 'Beans in May' })],
  ['tasks.create', () => ({ title: 'Order the seeds', to: 'ag_ava' })],
  ['tasks.addLine', () => ({ text: 'Order the seeds', clientId: 'line-1' })],
  ['tasks.update', (f) => ({ id: f.work.id, patch: { title: 'Draw another plan' } })],
  ['tasks.pause', (f) => ({ id: f.work.id })],
  ['tasks.give', (f) => ({ id: f.todo.id, to: 'ag_ava' })],
  ['tasks.finish', (f) => ({ id: f.todo.id, status: 'done' })],
  ['tasks.delete', (f) => ({ id: f.work.id })],
  ['todos.snooze', (f) => ({ id: f.todo.id, minutes: 30 })],
  ['todos.decline', (f) => ({ id: f.todo.id, reason: 'No time' })],
  ['calendar.add', (f) => ({ text: 'Buy soil', startAt: f.clock.now() + HOUR })],
  ['models.setPolicy', () => ({ agentId: 'ag_ava', policy: {} })],
];
for (const [method, params] of THE_PERSONS) {
  test(`${method} is not a page's: nothing is stored, and the window's same call goes through`, async (t) => {
    const f = filled(t);
    const stored = () => f.db.get<{ n: number }>('SELECT total_changes() AS n')!.n + f.extras.policyStore.size;
    const before = stored();
    assert.equal((await pageRequest(f.window, method, params(f))).error?.code, 'forbidden');
    await settle();
    assert.equal(stored(), before, 'nothing stored');
    assert.equal((await f.window.request(method, params(f))).error, undefined, 'the refusal is what stopped it');
    assert.ok(stored() > before);
  });
}

test('a page reads the chats and appointments without a link that lets someone in, and no file by its path', async (t) => {
  const f = filled(t);
  const link = 'https://meet.google.com/abc-defg-hij';
  const topics = ['chats', 'tasks'];
  await f.window.call('events.subscribe', { topics });
  await pageRequest(f.window, 'events.subscribe', { topics });
  const room = await f.window.call<{ id: string }>('chats.create', { title: 'Weekly', agentIds: ['ag_ava'], room: true, outsideLink: link });
  const at = f.clock.now() + HOUR;
  const { event } = await f.window.call<{ event: { id: string; rev: number } }>('calendar.add', { text: 'Fair', kind: 'event', startAt: at });
  await f.window.call('calendar.move', { id: event.id, startAt: at, endAt: at + HOUR, rev: event.rev, notes: `Join: ${link}` });
  await settle();

  const chats = (await pageRequest(f.window, 'chats.list', { includeHidden: true })).result as Array<Record<string, unknown>>;
  assert.deepEqual(chats.map(({ title }) => title).sort(), ['Garden', 'Weekly']);
  assert.ok(chats.every((chat) => Array.isArray(chat.members) && typeof chat.unread === 'number' && !('settings' in chat) && !('draft' in chat)));
  const { events, tz } = (await pageRequest(f.window, 'calendar.list', { from: at, to: at + 2 * HOUR })).result as { events: Array<Record<string, unknown>>; tz: string };
  assert.deepEqual(events.map(({ id, title, startAt, endAt }) => ({ id, title, startAt, endAt })), [{ id: event.id, title: 'Fair', startAt: at, endAt: at + HOUR }]);
  assert.ok(tz && !('notes' in events[0]) && !('meeting' in events[0]));
  for (const name of ['conversation.upserted', 'calendar.upserted']) assert.ok(heard(f.window, true, name).length > 0, `the page hears ${name}`);
  assert.equal(JSON.stringify([chats, events, heard(f.window, true)]).includes(link), false, 'no answer and no event carries the link');
  assert.ok(JSON.stringify(await f.window.call('chats.get', { id: room.id })).includes(link), 'the window has it');
  assert.ok(JSON.stringify(heard(f.window, false)).includes(link));

  assert.equal((await pageRequest(f.window, 'chats.get', { id: f.chat.id })).error?.code, 'forbidden');
  assert.equal((await pageRequest(f.window, 'files.readPath', { path: f.paths.data })).error?.code, 'forbidden');
  const lines = (await pageRequest(f.window, 'messages.list', { conversationId: f.chat.id })).result as Array<{ body: string }>;
  assert.ok(lines.some(({ body }) => body === 'Plant the beans'), 'the lines of a chat it knows');
});

test('a calendar row a page sees has the named fields alone, whatever a connected calendar says beyond them', () => {
  const row = { id: 'ev_1', ownerId: 'human', kind: 'event', title: 'Call', startAt: 1, endAt: 2, sourceId: 'src_1', externalId: 'x', etag: 'e', setBy: 'person', state: 'planned', meeting: { joinUrl: 'https://zoom.us/j/1' }, notes: 'https://zoom.us/j/1', createdBy: 'human', rev: 3, createdAt: 1, updatedAt: 2 };
  const seen = { id: 'ev_1', ownerId: 'human', kind: 'event', title: 'Call', startAt: 1, endAt: 2, sourceId: 'src_1', setBy: 'person', state: 'planned', createdAt: 1, updatedAt: 2 };
  assert.deepEqual(pageView('calendar.upserted', row), seen);
  assert.deepEqual(pageView('calendar.list', { events: [row], tasks: [], tz: 'UTC', staleSources: [] }), { events: [seen], tasks: [], tz: 'UTC', staleSources: [] });
});

test('the appointments of the person\'s other company here show in their window and on their phone, and in no page of either', async (t) => {
  const f = filled(t);
  const first = path.join(f.paths.data, 'pc', 'Autark');
  const dir = `${first} Companies`;
  const second = path.join(dir, 'company-2');
  for (const [folder, company] of [[first, 'Garden'], [second, 'Bakery']] as const) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'settings.json'), JSON.stringify({ profile: { name: 'Alex Lane', company } }));
  }
  const app = { dataDir: first, companies: { first, dir } };
  profileLogins(app); // one person in both companies
  const at = f.clock.now();
  const db = new DatabaseSync(path.join(second, 'workforce.db'));
  db.exec(`CREATE TABLE devices(name TEXT, self INTEGER, revoked_at INTEGER, kind TEXT, allow TEXT);
    CREATE TABLE calendar_sources(id TEXT, visible INTEGER);
    CREATE TABLE calendar_events(id TEXT, owner_id TEXT, kind TEXT, start_at INTEGER, end_at INTEGER, source_id TEXT, title TEXT, external_id TEXT);
    INSERT INTO calendar_events VALUES ('ev_b', 'human', 'event', ${at}, ${at + HOUR}, 'local', 'Bake', NULL)`);
  db.close();
  Object.assign(f.services, {
    host: { app },
    numbers: { self: () => ({ user: 1, device: 1 }), deviceByRef: () => ({ kind: 'phone', user: 1 }) },
  });
  await f.window.call('calendar.add', { text: 'Fair', kind: 'event', startAt: at });
  const time = { from: at, to: at + HOUR };
  const titles = (response: RpcResponse) => (response.result as { events: Array<{ title: string }> }).events.map(({ title }) => title).sort();
  const phone = new TestClient(f.server, { kind: 'device', deviceId: 'dev_phone', secure: true });
  for (const [name, client] of [['window', f.window], ['phone', phone]] as const) {
    assert.deepEqual(titles(await client.request('calendar.list', time)), ['Bake', 'Fair'], `the ${name} itself has both`);
    assert.deepEqual(titles(await pageRequest(client, 'calendar.list', time)), ['Fair'], `a page in the ${name} has this company's alone`);
  }
});

test('a page hears the events of its list and no other; the window hears them all', async (t) => {
  const f = filled(t);
  const topics = ['chats', 'tasks', 'org', 'providers', 'system', `chat:${f.chat.id}`, 'runs:ag_ava'];
  await f.window.call('events.subscribe', { topics });
  await pageRequest(f.window, 'events.subscribe', { topics });
  await f.window.call('chats.update', { id: f.chat.id, title: 'Yard' });
  await f.window.call('calendar.add', { text: 'Fair', kind: 'event', startAt: f.clock.now() + HOUR });
  await f.window.call('messages.send', { conversationId: f.chat.id, body: 'Go on' });
  await f.window.call('tasks.create', { title: 'Order the seeds' });
  f.services.settings.update({ profile: { name: 'Ada' } } as SettingsPatch);
  f.bus.emit('remote.updated', { incoming: [{ id: 'req_1', name: 'Phone', code: '4711' }] } as never);
  f.bus.emit('plugins.kept', { id: 'garden' });
  await settle();
  for (const event of ['conversation.upserted', 'calendar.upserted', 'settings.updated', 'remote.updated', 'plugins.kept']) {
    assert.ok(heard(f.window, false, event).length > 0, `the window hears ${event}`);
  }
  for (const event of ['message.created', 'task.upserted']) assert.ok(heard(f.window, true, event).length > 0, `the page hears ${event}`);
  assert.deepEqual([...new Set(heard(f.window, true).map(({ event }) => event))].filter((event) => !(PAGES_HEAR as ReadonlySet<string>).has(event)), []);
  assert.ok(JSON.stringify(heard(f.window, false, 'remote.updated')).includes('4711'), 'the window shows the code of a request');
});

test('a page hears of the calendar what it reads there: the person\'s and the company\'s appointments, no colleague\'s', async (t) => {
  const f = filled(t);
  await f.window.call('events.subscribe', { topics: ['tasks'] });
  await pageRequest(f.window, 'events.subscribe', { topics: ['tasks'] });
  const at = f.clock.now() + HOUR;
  await f.window.call('calendar.add', { text: 'Fair', kind: 'event', startAt: at });
  const { event } = await f.services.calendar!.add({ text: 'Dentist', kind: 'event', startAt: at }, 'per_anna0001');
  f.services.calendar!.remove(event.id, 'per_anna0001');
  await settle();
  const titles = (page: boolean) => heard(f.window, page, 'calendar.upserted').map(({ data }) => (data as { title: string }).title);
  assert.deepEqual([...new Set(titles(false))].sort(), ['Dentist', 'Fair'], 'the window hears both');
  assert.deepEqual([...new Set(titles(true))], ['Fair']);
  assert.equal(heard(f.window, false, 'calendar.removed').length, 1);
  assert.equal(heard(f.window, true, 'calendar.removed').length, 0);
});

test('a page reads the usage as it is known; asking the providers again stays the window\'s', async (t) => {
  const f = filled(t);
  const asked: unknown[] = [];
  Object.assign(f.services, { accounts: { usage: (refresh: unknown) => { asked.push(refresh); return []; } } });
  assert.equal((await pageRequest(f.window, 'usage.list', { refresh: true })).error, undefined);
  await f.window.call('usage.list', { refresh: true });
  assert.deepEqual(asked, [false, true]);
});

test('a task that waits for another program\'s call shows a page that it does, without the token', async (t) => {
  const f = filled(t);
  const token = 'tok_abcdefghijklmnop';
  await f.window.call('events.subscribe', { topics: ['tasks'] });
  await pageRequest(f.window, 'events.subscribe', { topics: ['tasks'] });
  const watch = { on: { hook: token }, since: f.clock.now() };
  const quest = f.tasks.create({ title: 'Deploys', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human' });
  const waits = f.tasks.create({ title: 'On a deploy', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ava', parentId: quest.id, watch });
  f.tasks.create({ title: 'Mine, on a deploy', assigneeKind: 'human', assigneeId: 'human', createdBy: 'ag_ava', watch });
  await settle();
  for (const [method, params] of [['tasks.list', undefined], ['tasks.get', { id: waits.id }], ['tasks.get', { id: quest.id }], ['todos.list', undefined]] as const) {
    const answer = await pageRequest(f.window, method, params);
    assert.equal(answer.error, undefined, method);
    assert.equal(JSON.stringify(answer.result).includes(token), false, method);
  }
  const seen = (await pageRequest(f.window, 'tasks.get', { id: waits.id })).result as typeof waits;
  assert.deepEqual(seen, forPage(f.tasks.get(waits.id)), 'the rest of the row is as it is');
  assert.deepEqual(seen.ledger.watch?.on, { hook: '' }, 'it says that it waits for a call');
  assert.ok(heard(f.window, true, 'task.upserted').length > 0);
  assert.equal(JSON.stringify(heard(f.window, true)).includes(token), false, 'no event carries it either');
  assert.ok(JSON.stringify(heard(f.window, false)).includes(token), 'the window hears the row as it is');
  assert.deepEqual((await f.window.call<typeof waits>('tasks.get', { id: waits.id })).ledger.watch?.on, { hook: token });
  assert.deepEqual(f.tasks.get(waits.id)?.ledger.watch?.on, { hook: token }, 'the stored row stays');
});

test('the person\'s phone over a secure transport passes on the same calls, and may make each of them itself', async (t) => {
  const f = filled(t);
  const phone: ClientScope = { kind: 'device', deviceId: 'dev_phone', secure: true };
  const client = new TestClient(f.server, phone);
  assert.deepEqual([...PAGES_MAY].filter((method) => scopeDenial(f.table.get(method)!.rule, phone)), [], 'the mark gives a phone no call it has not');
  assert.equal((await pageRequest(client, 'tasks.list')).error, undefined);
  assert.equal((await pageRequest(client, 'messages.send', { conversationId: f.chat.id, body: 'Order them' })).error?.code, 'forbidden');
  assert.equal((await client.request('messages.send', { conversationId: f.chat.id, body: 'Order them' })).error, undefined, 'the phone itself does');
  await pageRequest(client, 'events.subscribe', { topics: ['tasks'] });
  f.tasks.create({ title: 'Water the plants', assigneeKind: 'human', assigneeId: 'human', createdBy: 'human' });
  await settle();
  assert.ok(heard(client, true, 'task.upserted').length > 0, 'its pages hear their topics');
  assert.equal(heard(client, false, 'task.upserted').length, 0, 'the phone asked for none');
});

test('the mark only takes away: from any other connection than the person\'s own app it is refused', async (t) => {
  const f = rig(t, 'trust');
  const others: ClientScope[] = [
    { kind: 'owner' }, { kind: 'owner', agentId: 'ag_1' }, { kind: 'device', deviceId: 'dev_phone' }, { kind: 'device', deviceId: 'dev_phone', secure: false },
    { kind: 'person', personId: 'per_1', deviceId: 'dev_2', secure: true, role: 'ceo' },
    { kind: 'agent', agentId: 'ag_1', runId: 'run_1' }, { kind: 'peer', deviceId: 'dev_pc' },
  ];
  for (const scope of others) {
    const client = new TestClient(f.server, scope);
    assert.equal((await pageRequest(client, 'tasks.list')).error?.code, 'forbidden', JSON.stringify(scope));
    assert.equal((await pageRequest(client, 'events.subscribe', { topics: ['tasks'] })).error?.code, 'forbidden');
  }
  assert.equal(f.server.size, others.length);
});

test('a page\'s topics are its own: the window\'s stay, and each event says whose it is', async (t) => {
  const f = rig(t);
  const window = new TestClient(f.server, WINDOW);
  await window.call('events.subscribe', { topics: ['org'] });
  await pageRequest(window, 'events.subscribe', { topics: ['tasks'] });
  await window.call('tasks.create', { title: 'One' });
  f.bus.emit('agent.upserted', agent('ag_ava', 'Ava'));
  await settle();
  assert.equal(heard(window, false, 'task.upserted').length, 0, 'the window did not ask for tasks');
  assert.ok(heard(window, true, 'task.upserted').length > 0);
  assert.equal(heard(window, false, 'agent.upserted').length, 1);
  assert.equal(heard(window, true, 'agent.upserted').length, 0, 'the page did not ask for the team');
  await pageRequest(window, 'events.unsubscribe', { topics: ['org', 'tasks'] });
  const count = heard(window, true).length;
  f.bus.emit('agent.upserted', agent('ag_ben', 'Ben'));
  await window.call('tasks.create', { title: 'Two' });
  await settle();
  assert.equal(heard(window, false, 'agent.upserted').length, 2, 'the page left for itself only');
  assert.equal(heard(window, true).length, count, 'it left');
});

test('a page is no further connection and nobody who uses the company; it goes with the window', async (t) => {
  const f = rig(t);
  const window = new TestClient(f.server, WINDOW);
  await pageRequest(window, 'events.subscribe', { topics: ['tasks'] });
  assert.equal(f.server.size, 1);
  assert.equal(f.server.used, false);
  window.detach();
  await settle();
  assert.equal(f.server.size, 0);
  const again = new TestClient(f.server, WINDOW);
  await again.call('tasks.create', { title: 'Three' });
  await settle();
  assert.equal(heard(again, true).length, 0, 'a new connection starts without the page\'s topics');
  assert.equal(window.raw.received.filter((frame) => (frame as RpcEvent).event === 'task.upserted').length, 0);
});

test('a call of a page that runs ends with the window\'s connection', async (t) => {
  const f = rig(t);
  let ended = false;
  const { handler } = f.table.get('tasks.list')!;
  f.table.get('tasks.list')!.handler = (async (_params: unknown, ctx: HandlerContext) => {
    await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => { ended = true; resolve(); }, { once: true }));
    return [];
  }) as typeof handler;
  const window = new TestClient(f.server, WINDOW);
  void pageRequest(window, 'tasks.list');
  await settle();
  window.detach();
  await settle();
  assert.equal(ended, true);
});
