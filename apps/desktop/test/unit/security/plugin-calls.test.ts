// A plugin's own code calls Autark over its own connection (scope `plugin`) and has the calls and events that
// security/plugin-calls.ts names, in both modes: every other method of the whole table is refused, so one added later is
// too, before anything a method declares can open it. The person, an agent and a page keep what they had. A row comes to its
// code as to its dashboard, and a mini-app or a question in a line it writes starts nothing and asks nobody.
// Owns: these rules over the real server and table. Never: whose name a plugin's writes carry (plugins/plugin-writes.test.ts)
// or a page's calls (rpc/page-calls.test.ts).
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { createCalendar, stopCalendar } from '../../../src/runtime/compose/calendar.ts';
import { RemotePaths } from '../../../src/runtime/devices/sync/paths.ts';
import { PluginEars } from '../../../src/runtime/plugins/host/events.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { PLUGINS_HEAR, PLUGINS_READ, PLUGINS_SIGN, PLUGINS_STORE, pluginHas, pluginHears } from '../../../src/runtime/security/plugin-calls.ts';
import { maySubscribe } from '../../../src/runtime/rpc/scopes.ts';
import { checkCall } from '../../../src/runtime/security/rpc-guard.ts';
import { createSecurity } from '../../../src/runtime/security/service.ts';
import type { EventName } from '../../../src/shared/api/events.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { securityDefaults, type SecurityMode } from '../../../src/shared/model/security-settings.ts';
import type { SettingsPatch } from '../../../src/shared/model/system.ts';
import { agent } from '../chat/harness.ts';
import { TestClient, rpcFixture, settle } from '../rpc/s1-helpers.ts';

const PLUGIN: ClientScope = { kind: 'owner', guest: true, plugin: 'weather' };
const WINDOW: ClientScope = { kind: 'owner', desktop: true, person: true };
const LISTED = [...PLUGINS_READ, ...PLUGINS_STORE, ...PLUGINS_SIGN];
/** The listed calls that a switch of Settings › Security can close; all others are open. */
const SWITCHED = ['agents.instructions', 'files.uploadPath', 'skills.open'];

type Caller = Pick<HandlerContext, 'scope' | 'services' | 'signal'>;

function rig(t: TestContext, mode: SecurityMode = 'secure') {
  const table = createHandlerTable();
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.services.settings.update({ security: securityDefaults(mode) } as SettingsPatch);
  Object.assign(f.services, { security: createSecurity(() => f.services) });
  f.org.add(agent('ag_ava', 'Ava'));
  const as = (scope: ClientScope): Caller => ({ scope, services: f.services, signal: new AbortController().signal }) as Caller;
  return { ...f, table, as };
}

const forbidden = (method: string) => (error: { code?: string; message?: string }): boolean => {
  assert.equal(error.code, 'forbidden', `${method}: ${error.message}`);
  if (method !== 'security.saveTrustAgreement') assert.ok(error.message!.startsWith(`A plugin cannot call ${method}`), error.message); // that one has its own words
  return true;
};

test('the list: every name is a method, stands on it once and declares what is expected', (t) => {
  const { table } = rig(t);
  assert.equal(new Set(LISTED).size, LISTED.length);
  const declared = Object.fromEntries(LISTED.map((method) => [method, table.needOf(method)]).filter(([, need]) => need !== 'open'));
  t.diagnostic(`${LISTED.length} listed, not simply open: ${JSON.stringify(declared, (_key, value: unknown) => typeof value === 'function' ? 'by its params' : value)}`);
  for (const method of LISTED) assert.ok(table.get(method), `${method} is a method`);
  assert.deepEqual(Object.keys(declared).sort(), [...SWITCHED, 'plugins.keep'].sort(), 'plugins.keep asks for a switch from an agent alone: below it is open to the plugin in both modes');
  for (const need of Object.values(declared)) assert.ok(need !== 'person' && need !== 'person-secure');
});

for (const mode of ['secure', 'trust'] as const) {
  test(`${mode}: a plugin has the calls of its list and no other, over the whole table`, async (t) => {
    const f = rig(t, mode);
    for (const scope of [PLUGIN, { ...PLUGIN, person: true, desktop: true }, { ...PLUGIN, agentId: 'ag_ava' }] as ClientScope[]) {
      let refused = 0;
      for (const method of f.table.methods()) {
        const call = checkCall(method, f.table.needOf(method)!, { id: 'weather' }, f.as(scope));
        if (!pluginHas(method)) { refused++; await assert.rejects(call, forbidden(method)); continue; }
        if (SWITCHED.includes(method) && mode === 'secure') await call.catch(forbidden(method)); // as its switch stands
        else await call;
      }
      assert.equal(refused, f.table.methods().length - LISTED.length);
      assert.ok(refused > 2 * LISTED.length, `most of the table is not a plugin's (${refused})`);
    }
    for (const method of ['companies.remove', 'companies.leave', 'companies.tool', 'chats.delete', 'runs.cancel', 'notes.save', 'settings.update',
      'security.answer', 'security.saveTopic', 'security.saveTrustAgreement', 'security.requests', 'secrets.list', 'secrets.export', 'files.writePath', 'apps.list', 'browser.list']) {
      assert.ok(f.table.get(method), `${method} is a method`);
      assert.equal(pluginHas(method), false, method);
    }
    assert.deepEqual(f.services.security.requests(), [], 'nobody was asked');
  });

  test(`${mode}: a method that comes later is refused until it is put on the list, whatever it declares`, async (t) => {
    const f = rig(t, mode);
    const ran: string[] = [];
    f.table.add('garden.water' as never, { agent: 'open', params: { type: 'object', properties: {} } } as never, (() => { ran.push('ran'); return { ok: true }; }) as never);
    const weather = new TestClient(f.server, PLUGIN);
    const { error } = await weather.request('garden.water', {});
    assert.equal(error?.code, 'forbidden');
    assert.match(error!.message, /^A plugin cannot call garden\.water: /);
    assert.deepEqual(ran, []);
    await new TestClient(f.server, WINDOW).call('garden.water', {});
    await new TestClient(f.server, { kind: 'owner', agentId: 'ag_ava' }).call('garden.water', {});
    assert.deepEqual(ran, ['ran', 'ran'], 'the person and an agent have it');
  });

  test(`${mode}: the state of another plugin is not this one's to read or write`, async (t) => {
    const f = rig(t, mode);
    for (const method of ['plugins.keep', 'plugins.state']) {
      const need = f.table.needOf(method)!;
      await checkCall(method, need, { id: 'weather' }, f.as(PLUGIN));
      for (const params of [{ id: 'garden' }, { id: ['weather'] }, {}, undefined, [{ id: 'weather' }]]) {
        await assert.rejects(checkCall(method, need, params, f.as(PLUGIN)), /A plugin cannot call plugins\.(keep|state) for another plugin: .+autark\.state/);
      }
      await checkCall(method, need, { id: 'garden' }, f.as(WINDOW));
    }
  });
}

test('the calls that write under its name reach their handler', async (t) => {
  const f = rig(t);
  const weather = new TestClient(f.server, PLUGIN);
  for (const method of PLUGINS_SIGN) {
    const { error } = await weather.request(method, {}); // nothing named: the handler or its schema says what is missing
    assert.ok(error && error.code !== 'forbidden', `${method}: ${error?.code} ${error?.message}`);
  }
});

test('a refusal names what works, and every call it names is one a plugin has', async (t) => {
  const f = rig(t);
  const words = new Set<string>();
  for (const method of f.table.methods()) {
    if (pluginHas(method)) continue;
    await checkCall(method, f.table.needOf(method)!, {}, f.as(PLUGIN)).catch((error: Error) => words.add(error.message.replace(/^A plugin cannot call \S+: /, '')));
  }
  for (const text of words) for (const [name] of text.matchAll(/\b[a-z]+\.[a-z]+[A-Za-z]*\b/g)) {
    if (f.table.get(name)) assert.ok(pluginHas(name), `"${text}" names ${name}`);
  }
  await assert.rejects(checkCall('files.writePath', f.table.needOf('files.writePath')!, { path: 'x', text: '' }, f.as(PLUGIN)), /node:fs/);
  await assert.rejects(checkCall('tasks.delete', f.table.needOf('tasks.delete')!, { id: 'x' }, f.as(PLUGIN)), /tasks\.finish with status 'dropped'/);
});

const HELD: EventName[] = ['browser.view', 'browser.frame', 'browser.sessions', 'remote.updated', 'relay.updated', 'myId.updated', 'pwa.updated', 'secrets.changed',
  'apps.changed', 'account.sign_in_failed', 'calls.live', 'calls.voiceControl', 'calls.look', 'screen.ask', 'task.draft', 'tabs.changed', 'person.notice', 'broker.setup', 'agent.request', 'run.item', 'activity.changed'];

test('events: what a plugin hears is what it can read', () => {
  for (const [event, method] of Object.entries(PLUGINS_HEAR)) assert.ok(PLUGINS_READ.has(method), `${event}: ${method} is on the list`);
  for (const event of HELD) assert.equal(pluginHears(event), false, event);
  assert.equal(pluginHears('something.new' as EventName), false);
});

test('events: the topics a plugin may name, each filter for itself', () => {
  for (const topic of ['browser:ag_ava', 'browser', 'phone:ph_1', 'calls', 'something', 'chat:', 'runs:', '']) assert.equal(maySubscribe(PLUGIN, topic as never), false, topic);
  for (const topic of ['chats', 'tasks', 'org', 'providers', 'system', 'chat:c1', 'runs:ag_ava']) assert.equal(maySubscribe(PLUGIN, topic as never), true, topic);
  assert.equal(maySubscribe({ ...PLUGIN, person: true, desktop: true }, 'browser:ag_ava'), false, 'the plugin counts, whatever else the scope says');
  for (const scope of [WINDOW, { kind: 'owner', agentId: 'ag_ava' }] as ClientScope[]) assert.equal(maySubscribe(scope, 'browser:ag_ava'), true, 'as before');
});
test('events: its subscription keeps no topic of an agent\'s live browser, and what it cannot read is held back on the others', async (t) => {
  const f = rig(t, 'trust');
  const weather = new TestClient(f.server, PLUGIN);
  const window = new TestClient(f.server, WINDOW);
  const topics = ['browser:ag_ava', 'providers', 'system', 'runs:ag_ava', 'org', 'tasks', 'chats'];
  for (const client of [weather, window]) await client.call('events.subscribe', { topics });
  const names = (client: TestClient): string[] => [...new Set(client.events().map(({ event }) => event as string))].sort();
  const send = async (events: Array<[string, unknown]>): Promise<void> => { for (const [event, data] of events) f.bus.emit(event as never, data as never); await settle(); };

  await send([['browser.view', { agentId: 'ag_ava', tabs: [] }], ['browser.frame', { agentId: 'ag_ava', data: 'x' }]]); // browser:ag_ava
  await send([['account.sign_in_failed', { id: 'acc_1', error: 'x' }]]); // providers
  await send([['remote.updated', { incoming: [{ id: 'r', name: 'x', code: '4711' }] }], ['apps.changed', { id: 'app_1' }], ['secrets.changed', {}]]); // system
  assert.deepEqual(names(weather), []);
  for (const event of ['browser.view', 'browser.frame', 'account.sign_in_failed', 'remote.updated', 'apps.changed']) assert.ok(names(window).includes(event), `the window hears ${event}`);

  await send([['usage.updated', { usage: [] }], ['theme.updated', {}], ['run.upserted', { id: 'run_1', agentId: 'ag_ava' }], ['cloud.changed', { id: 'c' }]]); // what it can read: usage.list, theme.get, agents.runs, cloud.list
  assert.deepEqual(names(weather), ['cloud.changed', 'run.upserted', 'theme.updated', 'usage.updated']);
});

test('events: autark.on goes through the same filter', (t) => {
  const f = rig(t, 'trust');
  const heard: string[] = [];
  const ears = new PluginEars(f.bus, PLUGIN, (event) => heard.push(event));
  t.after(() => ears.close());
  ears.hear(['calls.signal', 'message.created', 'task.upserted', 'browser.frame', 'remote.updated', 'notify', ...HELD]);
  for (const event of HELD) f.bus.emit(event as never, { agentId: 'ag_ava', incoming: [] } as never);
  f.bus.emit('calls.signal' as never, { to: 'x' } as never);
  assert.deepEqual(heard, []);
  const chat = f.chats.create({ title: 'Garden', agentIds: ['ag_ava'], createdBy: 'human' });
  f.chats.send({ conversationId: chat.id, body: 'Plant the beans', authorId: 'human', authorKind: 'human' });
  f.tasks.create({ title: 'Buy soil', assigneeKind: 'human', assigneeId: 'human', createdBy: 'ag_ava' });
  assert.deepEqual([...new Set(heard)].filter((event) => event !== 'notify').sort(), ['message.created', 'task.upserted']);
});

test('a row comes to its code as to a dashboard, over a call, a subscription and autark.on: no meeting link, no address a task is woken at', async (t) => {
  const f = rig(t, 'trust');
  Object.assign(f.services, { host: { app: { dataDir: f.paths.data } } }); // the window's calendar looks at this PC's companies
  createCalendar(f.services);
  t.after(() => stopCalendar(f.services));
  const [link, token] = ['https://meet.google.com/abc-defg-hij', 'tok_abcdefghijklmnop'];
  const weather = new TestClient(f.server, PLUGIN);
  const window = new TestClient(f.server, WINDOW);
  for (const client of [weather, window]) await client.call('events.subscribe', { topics: ['chats', 'tasks'] });
  const heard: Array<{ event: string; data: unknown }> = [];
  const ears = new PluginEars(f.bus, PLUGIN, (event, data) => heard.push({ event, data }));
  t.after(() => ears.close());
  ears.hear(['conversation.upserted', 'calendar.upserted', 'task.upserted']);

  const room = await window.call<{ id: string }>('chats.create', { title: 'Weekly', agentIds: ['ag_ava'], room: true, outsideLink: link });
  const at = f.clock.now() + 3_600_000;
  const { event } = await window.call<{ event: { id: string; rev: number } }>('calendar.add', { text: 'Fair', kind: 'event', startAt: at });
  await window.call('calendar.move', { id: event.id, startAt: at, endAt: at + 3_600_000, rev: event.rev, notes: `Join: ${link}` });
  const waits = f.tasks.create({ title: 'On a deploy', assigneeKind: 'human', assigneeId: 'human', createdBy: 'ag_ava', watch: { on: { hook: token }, since: f.clock.now() } });
  await settle();

  const answers: string[] = [];
  for (const [method, params, row] of [['chats.list', { includeHidden: true }, 'Weekly'], ['chats.get', { id: room.id }, 'Weekly'], ['calendar.list', { from: at, to: at + 7_200_000 }, 'Fair'],
    ['tasks.list', {}, 'On a deploy'], ['tasks.get', { id: waits.id }, 'On a deploy'], ['todos.list', {}, 'On a deploy']] as const) {
    const answer = JSON.stringify(await weather.call(method, params));
    assert.ok(answer.includes(row), `${method} answers the row`);
    answers.push(answer);
  }
  for (const [way, got] of [['the subscription', weather.events()], ['autark.on', heard]] as const) {
    for (const name of ['conversation.upserted', 'calendar.upserted', 'task.upserted']) assert.ok(got.some((one) => one.event === name), `${way} brings ${name}`);
    answers.push(JSON.stringify(got));
  }
  for (const answer of answers) for (const secret of [link, token]) assert.equal(answer.includes(secret), false, answer.slice(0, 300));
  const all = JSON.stringify([window.events(), await window.call('chats.get', { id: room.id }), await window.call('tasks.get', { id: waits.id })]);
  assert.ok(all.includes(link) && all.includes(token), 'the window has both');
});

test('no call opens another door: not what a tool answered an agent, not a file of another PC, not the names of a login', async (t) => {
  const f = rig(t, 'trust');
  const weather = new TestClient(f.server, PLUGIN);
  const asked: unknown[] = [];
  const others = new RemotePaths(f.services, undefined as never, {} as never);
  others.forward = (async (...call: unknown[]) => { asked.push(call); return { id: 'file_other' }; }) as never;
  // A tool's answer is kept as the agent got it: with the address a task is woken at, with a meeting's link.
  f.services.runs.start({ id: 'run_1', agentId: 'ag_ava', trigger: 'message' } as never);
  for (const [method, params, instead] of [['runs.items', { runId: 'run_1' }, /agents\.runs/], ['agents.log', { id: 'ag_ava' }, /agents\.runs/],
    ['files.readPath', { path: f.paths.data, device: 'dev_other' }, /node:fs/], ['files.listPath', { path: f.paths.data }, /node:fs/]] as const) {
    const { error } = await weather.request(method, params);
    assert.equal(error?.code, 'forbidden', method);
    assert.match(error!.message, instead);
  }
  const chart = path.join(f.paths.data, 'chart.txt');
  writeFileSync(chart, 'sun');
  assert.match((await weather.request('files.uploadPath', { path: chart, device: 'dev_other' })).error!.message, /files on this PC.+without `device`/);
  assert.deepEqual(asked, [], 'no other PC was asked');
  const { id } = await weather.call<{ id: string }>('files.uploadPath', { path: chart });
  assert.equal(Buffer.from((await weather.call<{ dataBase64: string }>('files.read', { id })).dataBase64, 'base64').toString(), 'sun', 'a file of this PC it hangs on a line');
  for (const method of LISTED) {
    const { params } = f.table.get(method)! as { params?: { properties?: object } };
    assert.equal(Object.hasOwn(params?.properties ?? {}, 'device'), method === 'files.uploadPath', `${method} names no other PC`);
  }
});

test('an account and a PC come without where the login is kept and without the key that wakes; a refresh asks no provider', async (t) => {
  const f = rig(t, 'trust');
  const account = { id: 'acc_1', provider: 'claude', label: 'Plan', auth: 'cli', state: 'ready', priority: 1, enabled: true, detected: false, createdAt: 1,
    home: 'HOME_MARK', secretId: 'SECRET_MARK', personKey: 'KEY_MARK', envVar: 'VAR_MARK', baseUrl: 'https://u:URL_MARK@example.test' };
  const asked: unknown[] = [];
  Object.assign(f.services, { accounts: { list: () => [account], usage: async (refresh: unknown) => { asked.push(refresh); return []; } } });
  const [weather, window] = [PLUGIN, WINDOW].map((scope) => new TestClient(f.server, scope)) as [TestClient, TestClient];
  for (const client of [weather, window]) await client.call('events.subscribe', { topics: ['providers', 'org', 'system'] });
  const heard: unknown[] = [];
  const ears = new PluginEars(f.bus, PLUGIN, (_event, data) => heard.push(data));
  t.after(() => ears.close());
  ears.hear(['account.upserted', 'device.upserted']);
  f.bus.emit('account.upserted', account as never);
  f.bus.emit('device.upserted', { id: 'dev_1', name: 'Laptop', caps: { wakeKey: 'WAKE_MARK', shell: true } } as never);
  await settle();
  const has = [await weather.call('accounts.list', {}), weather.events(), heard].map((seen) => JSON.stringify(seen));
  for (const seen of has) { assert.match(seen, /"label":"Plan"/); assert.doesNotMatch(seen, /_MARK/); }
  for (const seen of has.slice(1)) assert.match(seen, /"shell":true,"wakeable":true/);
  assert.match(JSON.stringify(window.events()), /HOME_MARK.+WAKE_MARK/, 'the window has them');
  await weather.call('usage.list', { refresh: true });
  await window.call('usage.list', { refresh: true });
  assert.deepEqual(asked, [false, true], 'the plugin reads what is known, the window has it asked again');
});
test('the settings and the cloud machines come without what lets someone in: no meeting address, no way to a model\'s key, no address of a session', async (t) => {
  const f = rig(t, 'trust');
  const [link, server, session] = ['https://meet.google.com/abc-defg-hij', 'https://models.example.com/invented-key/v1', 'https://claude.ai/code/session_invented'];
  f.services.settings.update({ meetings: { addresses: [{ name: 'My room', address: link }] }, providers: { mine: { name: 'My models', protocol: 'openai-chat', url: server, key: 'secret://sec_invented', models: ['m1'] } } } as SettingsPatch);
  Object.assign(f.services, { cloud: { jobs: { open: () => [], line: { views: () => [{ id: 'cl_1', name: 'Machine', state: 'ready', since: 1, url: session, account: 'Plan', jobs: [] }] } } } });
  const [weather, window] = [PLUGIN, WINDOW].map((scope) => new TestClient(f.server, scope)) as [TestClient, TestClient];
  for (const client of [weather, window]) await client.call('events.subscribe', { topics: ['system'] });
  const heard: unknown[] = [];
  const ears = new PluginEars(f.bus, PLUGIN, (_event, data) => heard.push(data));
  t.after(() => ears.close());
  ears.hear(['settings.updated']);
  f.bus.emit('settings.updated', f.services.settings.get());
  await settle();
  for (const [way, got] of [['settings.get', await weather.call('settings.get')], ['the subscription', weather.events()], ['autark.on', heard]] as const) {
    const seen = JSON.stringify(got);
    assert.match(seen, /"providers":\{"mine":\{"name":"My models"/, `${way} brings the settings`);
    for (const kept of [link, 'My room', server, 'sec_invented']) assert.equal(seen.includes(kept), false, `${way}: ${kept}`);
  }
  const machines = JSON.stringify(await weather.call('cloud.list'));
  assert.ok(machines.includes('"name":"Machine"') && !machines.includes(session), machines);
  const all = JSON.stringify([window.events(), await window.call('settings.get'), await window.call('cloud.list')]);
  for (const kept of [link, server, 'sec_invented', session]) assert.ok(all.includes(kept), `the window has ${kept}`);
  assert.ok(f.services.settings.get().meetings?.addresses?.length, 'what is stored stays as it is');
});

test('events: of the calendar it hears the rows calendar.list answers it, the person\'s own and the company\'s', async (t) => {
  const f = rig(t, 'trust');
  const weather = new TestClient(f.server, PLUGIN);
  await weather.call('events.subscribe', { topics: ['tasks'] });
  const heard: string[] = [];
  const ears = new PluginEars(f.bus, PLUGIN, (_event, data) => heard.push((data as { ownerId: string }).ownerId));
  t.after(() => ears.close());
  ears.hear(['calendar.upserted', 'calendar.removed']);
  for (const name of ['calendar.upserted', 'calendar.removed']) for (const ownerId of ['human', 'company', 'ag_ava', 'per_robin']) f.bus.emit(name as never, { id: 'ev', ownerId } as never);
  await settle();
  assert.deepEqual(heard, ['human', 'company', 'human', 'company']);
  assert.equal(weather.events().length, 4);
});

test('events: a name in autark.on that brings nothing is said once in the plugin\'s log, with those that do', (t) => {
  const f = rig(t);
  const log: string[] = [];
  const ears = new PluginEars(f.bus, PLUGIN, () => undefined, (text) => { log.push(text); });
  t.after(() => ears.close());
  ears.hear(['message.created', 'notify']);
  assert.ok(!log.length);
  ears.hear(['message.created', 'secrets.changed', 'constructor']);
  ears.hear(['message.created', 'secrets.changed', 'constructor', 'task.changed']);
  assert.equal(log.length, 3);
  assert.match(log[0]!, /^autark\.on\("secrets\.changed"\) brings nothing: a plugin hears /);
  for (const name of [...Object.keys(PLUGINS_HEAR), 'notify']) assert.ok(log[0]!.includes(name), name);
  assert.ok(log[1]!.startsWith('autark.on("constructor")') && log[2]!.startsWith('autark.on("task.changed")'));
  ears.hear(['activity.changed']);
  ears.hear(['activity.changed', 'agent.activity']);
  assert.deepEqual(log.slice(3), ['autark.on("activity.changed") brings nothing: agent.activity brings the agents at work, each time that changes.']);
});

test('an upload in pieces belongs to the plugin that began it', async (t) => {
  const f = rig(t);
  const [weather, garden, window] = [PLUGIN, { ...PLUGIN, plugin: 'garden' } as ClientScope, WINDOW].map((scope) => new TestClient(f.server, scope));
  const piece = (index: number, text: string, final = false) => ({ uploadId: 'up_weather001', index, dataBase64: Buffer.from(text).toString('base64'), final, name: 'days.txt', mime: 'text/plain' });
  await weather!.call('files.uploadChunk', piece(0, 'sun '));
  for (const other of [garden!, window!]) assert.equal((await other.request('files.uploadChunk', piece(1, 'fog', true))).error?.code, 'forbidden');
  const { file } = await weather!.call<{ file: { id: string } }>('files.uploadChunk', piece(1, 'rain', true));
  const { dataBase64 } = await weather!.call<{ dataBase64: string }>('files.read', { id: file.id });
  assert.equal(Buffer.from(dataBase64, 'base64').toString(), 'sun rain');
});

test('a mini-app and a question in its line: no to-do comes of it, and the line takes no event for an agent', async (t) => {
  const f = rig(t, 'trust');
  const window = new TestClient(f.server, WINDOW);
  const chat = f.chats.create({ title: 'Garden', agentIds: ['ag_ava'], createdBy: 'human' });
  const body = 'Look:\n\n```app title="Beds" todo=true\n<script>wf.send("go")</script>\n```\n\n```ui\n{"type":"approve","id":"seeds","action":"Order the seeds","why":"They have to be in the ground by May."}\n```\n';
  await new TestClient(f.server, PLUGIN).call('messages.send', { conversationId: chat.id, body });
  await settle();
  const line = f.chats.messages(chat.id).find((message) => message.body.startsWith('Look:'))!;
  assert.equal(line.authorKind, 'external');
  assert.equal(f.tasks.list({}).length, 0);
  assert.match((await window.request('blocks.event', { messageId: line.id, blockIndex: 0, name: 'go', data: {} })).error!.message, /a message written by an agent/);
});
