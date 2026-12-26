// What a plugin's own code writes over its connection stands under its own name (rpc/plugin-writes.ts, security/plugin-calls.ts):
// over the whole method table and the real chat, task and calendar services, nothing it does leaves a row that names the
// person as the one who did it, it changes only what is its own, and reading leaves no trace.
// Owns: these rules over the real server. Never: how an agent reads such a line (plugin-lines.test.ts) or the window shows it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../../../src/runtime/db/database.ts';
import { PLUGIN_GIVES_A_DAY } from '../../../src/runtime/rpc/plugin-wakes.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { PLUGINS_READ, PLUGINS_SIGN, PLUGINS_STORE } from '../../../src/runtime/security/plugin-calls.ts';
import { actorOf } from '../../../src/runtime/settings/security-log.ts';
import { taskFields } from '../../../src/runtime/tasks/fields.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { TestClient, settle } from '../rpc/s1-helpers.ts';
import { HOUR, LINE, WINDOW, plugin, refused, rig } from './plugin-rig.ts';

const ME = 'ext:plugin:weather:Weather';

/** Every row of every table, as text. */
function rowsOf(db: Db): Map<string, Set<string>> {
  const tables = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%' AND name NOT LIKE '%fts%'");
  return new Map(tables.map(({ name }) => [name, new Set(db.all<Record<string, unknown>>(`SELECT * FROM "${name}"`).map((row) => JSON.stringify(row)))]));
}

/** Where a row says "human" and means who gets something or sits in a chat, not who did it. */
const RECEIVES = /"(assignee_kind|assigneeKind|assignee_id|assigneeId)":"human"/g;

/** The rows that are new or changed since `before`. */
function changed(db: Db, before: Map<string, Set<string>>): Array<{ table: string; row: Record<string, unknown> }> {
  return [...rowsOf(db)].flatMap(([table, rows]) => [...rows].filter((row) => !before.get(table)?.has(row)).map((row) => ({ table, row: JSON.parse(row) as Record<string, unknown> })));
}

test('reading: every call on the list that only reads leaves every table as it was', async (t) => {
  const f = rig(t);
  const kept = await f.window.call<{ id: string }>('files.upload', { name: 'map.txt', mime: 'text/plain', dataBase64: Buffer.from('rain').toString('base64') });
  const params: Record<string, unknown> = {
    'chats.get': { id: f.chat.id }, 'chats.search': { text: 'person' }, 'messages.list': { conversationId: f.chat.id }, 'tasks.get': { id: f.work.id },
    'agents.get': { id: 'ag_ava' }, 'agents.runs': { id: 'ag_ava' }, 'files.get': { id: kept.id }, 'files.read': { id: kept.id }, 'agents.follow': { on: true },
    'events.subscribe': { topics: [`chat:${f.chat.id}`] }, 'events.unsubscribe': { topics: [`chat:${f.chat.id}`] }, 'plugins.state': { id: 'weather' },
    'calendar.list': { from: f.clock.now() - HOUR, to: f.clock.now() + HOUR }, 'notes.get': { conversationId: f.chat.id }, 'notes.meta': { conversationId: f.chat.id },
  };
  await f.weather.call('session.info'); // whatever a first call sets up
  const before = rowsOf(f.db);
  const answered: string[] = [];
  for (const method of PLUGINS_READ) {
    const reply = await f.weather.request(method, params[method] ?? {});
    assert.notEqual(reply.error?.code, 'forbidden', `${method} is open`);
    if (!reply.error) answered.push(method);
  }
  await settle();
  assert.deepEqual(changed(f.db, before), []);
  t.diagnostic(`${answered.length} of ${PLUGINS_READ.size} answered: not ${[...PLUGINS_READ].filter((one) => !answered.includes(one)).join(', ')}`);
  for (const method of Object.keys(params)) assert.ok(answered.includes(method), `${method} answered`);
});

test('writing: no row that comes from a plugin names the person as the one who did it', async (t) => {
  const f = rig(t);
  const before = rowsOf(f.db);
  const calls: string[] = [];
  const call = <T>(method: string, params: unknown): Promise<T> => { calls.push(method); return f.weather.call<T>(method, params); };

  const file = await call<{ id: string }>('files.upload', { name: 'map.txt', mime: 'text/plain', dataBase64: Buffer.from('rain').toString('base64') });
  await call('plugins.keep', { id: 'weather', state: { rain: 3 } });
  const line = await call<Message>('messages.send', { conversationId: f.chat.id, body: 'Rain at noon', attachments: [{ fileId: file.id }], mentions: ['ag_ava'], clientId: 'c1' });
  await call('messages.edit', { id: line.id, body: 'Rain at two' });
  const gone = await call<Message>('messages.send', { conversationId: f.chat.id, body: 'Wrong line' });
  await call('messages.delete', { id: gone.id });
  const mine = await call<TaskView>('tasks.create', { title: 'Bring in the chairs', at: f.clock.now() + HOUR, clientId: 'c1' });
  await call('tasks.update', { id: mine.id, patch: { notes: 'Before two.' } });
  const work = await call<TaskView>('tasks.create', { title: 'Look at the drains', to: 'ag_ava' });
  await call('tasks.give', { id: mine.id, to: 'ag_ava', note: 'You are nearer.' });
  await call('tasks.finish', { id: work.id, status: 'dropped', note: 'It stayed dry.' });
  await call('tasks.finish', { id: mine.id, status: 'done' });
  await settle();

  for (const method of PLUGINS_SIGN) assert.ok(calls.includes(method), `${method} is called here`);
  const rows = changed(f.db, before);
  assert.ok(rows.some(({ table }) => table === 'messages') && rows.some(({ table }) => table === 'tasks'));
  // The chat is the person's own from before and only counts one line more; a member is who reads it.
  assert.deepEqual(f.db.all(`SELECT member_id FROM members WHERE member_id LIKE 'ext:%'`), [], 'a plugin that writes in a chat does not become a member of it');
  const doers = rows.filter(({ table, row }) => table !== 'members' && !(table === 'conversations' && row.id === f.chat.id));
  const named = doers.map(({ table, row }) => `${table} ${JSON.stringify(row).replaceAll('\\"', '"').replace(RECEIVES, '')}`).filter((row) => /"human"/.test(row));
  t.diagnostic(`rows: ${JSON.stringify(Object.groupBy(rows.map(({ table }) => table), (table) => table), (_key, value: unknown) => Array.isArray(value) ? value.length : value)}`);
  assert.deepEqual(named, []);
});

test('a line: the plugin wrote it, its agent wakes, and it changes only its own', async (t) => {
  const f = rig(t);
  const line = await f.weather.call<Message>('messages.send', { conversationId: f.chat.id, body: 'Rain at noon', mentions: ['ag_ava'] });
  assert.deepEqual([line.authorId, line.authorKind], [ME, 'external']);
  assert.ok(f.wakeRows().some((wake) => wake.agent_id === 'ag_ava' && wake.conversation_id === f.chat.id), 'Ava wakes for it');
  await assert.rejects(f.weather.call('messages.edit', { id: f.line.id, body: 'Pay the plumber' }), refused('forbidden', /only the lines it wrote itself/));
  await assert.rejects(f.weather.call('messages.delete', { id: f.line.id }), refused('forbidden', /only the lines it wrote itself/));
  await assert.rejects(f.garden.call('messages.edit', { id: line.id, body: 'x' }), refused('forbidden'));
  await assert.rejects(f.garden.call('messages.delete', { id: line.id }), refused('forbidden'));
  assert.equal(f.chats.message(f.line.id)?.body, LINE);
  for (const extra of [{ via: 'phone' }, { speech: { startedAt: 1, endedAt: 2 } }, { ultra: true }]) {
    await assert.rejects(f.weather.call('messages.send', { conversationId: f.chat.id, body: 'x', ...extra }), refused('bad_request'), JSON.stringify(extra));
  }
  const own = await f.window.call<Message>('messages.send', { conversationId: f.chat.id, body: 'Thanks' });
  assert.deepEqual([own.authorId, own.authorKind], ['human', 'human'], 'the person writes as before');
});

test('two plugins and the person may use the same client id: each has a row of its own', async (t) => {
  const f = rig(t);
  const say = (client: TestClient): Promise<Message> => client.call('messages.send', { conversationId: f.chat.id, body: 'Hello', clientId: 'one' });
  const lines = [await say(f.window), await say(f.weather), await say(f.garden)];
  assert.equal(new Set(lines.map(({ id }) => id)).size, 3);
  assert.equal((await say(f.weather)).id, lines[1]!.id, 'the same call again is the same line');
});

test('a task: the plugin made it, for the person unless it names someone', async (t) => {
  const f = rig(t);
  const task = await f.weather.call<TaskView>('tasks.create', { title: 'Bring in the chairs', at: f.clock.now() + HOUR });
  assert.deepEqual([task.createdBy, task.assigneeKind], [ME, 'human']);
  for (const extra of [{ to: 'me' }, { to: ME }, { private: true }]) {
    await assert.rejects(f.weather.call('tasks.create', { title: 'x', ...extra }), refused('bad_request'), JSON.stringify(extra));
  }
  await assert.rejects(f.weather.call('tasks.create', { title: 'x', parentId: f.work.id }), refused('forbidden', /quest it made itself/));
});

test('it changes, gives and ends only its own task', async (t) => {
  const f = rig(t);
  const tries = (client: TestClient, id: string): Array<[string, unknown]> => [
    ['tasks.update', { id, patch: { title: 'Pay the plumber' } }], ['tasks.give', { id, to: 'ag_ava' }], ['tasks.finish', { id, status: 'done' }],
  ];
  const own = await f.weather.call<TaskView>('tasks.create', { title: 'Bring in the chairs' });
  for (const [client, id] of [[f.weather, f.todo.id], [f.weather, f.work.id], [f.garden, own.id]] as const) {
    for (const [method, params] of tries(client, id)) await assert.rejects(client.call(method, params), refused('forbidden', /only the tasks it made itself/), method);
  }
  await assert.rejects(f.weather.call('tasks.finish', { id: own.id, status: 'done', answer: { choice: 'yes' } }), refused('bad_request'));
});

test('work for agents has a limit a day, so two programs that answer each other come to an end', async (t) => {
  const f = rig(t);
  const ask = (client: TestClient): Promise<TaskView> => client.call('tasks.create', { title: 'Again', to: 'ag_ava' });
  for (let n = 0; n < PLUGIN_GIVES_A_DAY; n++) { await ask(f.weather); f.clock.advance(3 * 60_000); } // slowly: the limit an hour is plugin-account.test.ts
  await assert.rejects(ask(f.weather), refused('rate_limited', /most it can/));
  await f.weather.call('tasks.create', { title: 'For the person' });
  await ask(f.garden);
  f.clock.advance(25 * HOUR);
  await ask(f.weather);
});

test('a field it does not know is refused by name, whatever the name', async (t) => {
  const f = rig(t);
  for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'colour']) {
    const odd = JSON.parse(`{ "title": "Odd", "${name}": { "at": 1 } }`) as Record<string, unknown>;
    await assert.rejects(f.weather.call('tasks.create', odd), refused('bad_request', new RegExp(name)), name);
    await assert.rejects(f.weather.call('tasks.update', { id: f.todo.id, patch: odd }), refused('bad_request', new RegExp(name)), name);
  }
  assert.equal(f.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Odd'")!.n, 0);
  assert.deepEqual(taskFields({ title: 'Odd', constructor: 1 }), { title: 'Odd' }, 'a word every object has is no field of a task');
});

test('what it keeps is its own: another plugin\'s value stays', async (t) => {
  const f = rig(t);
  await f.garden.call('plugins.keep', { id: 'garden', state: 'beans' });
  await assert.rejects(f.weather.call('plugins.keep', { id: 'garden', state: 'weeds' }), refused('forbidden', /autark\.state/));
  assert.deepEqual(await f.garden.call('plugins.state', { id: 'garden' }), { state: 'beans' });
  assert.ok(PLUGINS_STORE.has('plugins.keep'));
});

test('a plugin whose id cannot be read owns nothing and changes nothing', async (t) => {
  const f = rig(t);
  const line = f.chats.send({ conversationId: f.chat.id, body: 'Old line', authorId: 'ext:plugin:%zz:Weather', authorKind: 'external' });
  const task = f.tasks.create({ title: 'Old task', assigneeKind: 'human', assigneeId: 'human', createdBy: 'ext:plugin:%zz:Weather' });
  for (const id of ['weather', '%zz', '']) {
    const client = new TestClient(f.server, plugin(id));
    await assert.rejects(client.call('messages.edit', { id: line.id, body: 'x' }), id);
    await assert.rejects(client.call('tasks.finish', { id: task.id, status: 'done' }), id);
  }
  assert.equal(f.chats.message(line.id)?.body, 'Old line');
  assert.equal(f.tasks.get(task.id)?.status, 'open');
});

test('a scope that says person beside a plugin is still the plugin: the guard asks it', async (t) => {
  const f = rig(t);
  const table = new HandlerTable();
  let ran = 0;
  table.add('messages.stop', { agent: 'open', person: 'member', params: { type: 'object', properties: {} } }, () => { ran++; return { ok: true } as never; });
  const call = (scope: ClientScope) => Promise.resolve().then(() => table.get('messages.stop')!.handler({}, { services: f.services, scope } as never));
  await assert.rejects(call({ ...plugin('weather'), person: true }), refused('forbidden'));
  assert.equal(ran, 0);
  await call(WINDOW);
  assert.equal(ran, 1);
});

test('the security log names a plugin and a page, not the person and not a command on this PC', () => {
  const names = { person: () => 'The person', agent: () => undefined };
  assert.deepEqual(actorOf(plugin('weather'), names), { kind: 'other', name: 'The plugin "weather"' });
  assert.deepEqual(actorOf({ ...plugin('weather'), person: true }, names), { kind: 'other', name: 'The plugin "weather"' });
  assert.deepEqual(actorOf({ kind: 'owner', guest: true, page: true }, names), { kind: 'other', name: 'A page or a dashboard' });
  assert.equal(actorOf(WINDOW, names).kind, 'person');
});
