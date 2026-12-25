// Two CEOs of one company, at the door of one PC: the code of a plugin works for the person of the PC it runs on. So of the
// other CEO's own chat with an agent it finds, hears and writes no more than that person's window, and the hook before a turn
// and the tools it offers name no such chat to it.
// Owns: that rule over a plugin's calls (rpc/page-client.ts showsPerson, rpc/actor.ts), its writes (rpc/plugin-writes.ts,
// handlers/messages.ts), what autark.on brings (plugins/host/events.ts), its turn hook (plugins/turn-lines.ts) and its tools
// (plugins/tools.ts). Never: which calls a plugin has at all (security/plugin-calls.test.ts) or a page's (ceo-pages-door.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { PluginCode, PluginOffers } from '../../../src/runtime/contracts/plugins.ts';
import { MediaService } from '../../../src/runtime/media/service.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import { PluginEars } from '../../../src/runtime/plugins/host/events.ts';
import type { AskOptions } from '../../../src/runtime/plugins/host/process.ts';
import { readOffers } from '../../../src/runtime/plugins/host/protocol.ts';
import { PluginTools } from '../../../src/runtime/plugins/tools.ts';
import { askPlugins } from '../../../src/runtime/plugins/turn-lines.ts';
import { OwnEvents } from '../../../src/runtime/rpc/own-events.ts';
import { showsPerson } from '../../../src/runtime/rpc/page-client.ts';
import { createSecurity } from '../../../src/runtime/security/service.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { MediaInfo } from '../../../src/shared/model/media.ts';
import type { AgentActivity, Run } from '../../../src/shared/model/runs.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { FileRef, SettingsPatch } from '../../../src/shared/model/system.ts';
import { type At, code, FIRST, listed, MARA, OTTO, pc } from './ceo-pc.ts';
import { settle, TestClient } from './s1-helpers.ts';

const SCOPE: ClientScope = { kind: 'owner', guest: true, plugin: 'weather' };

/** The PC of that CEO with the plugin "weather" on it, and the plugin's session. */
function withPlugin(t: TestContext, user: 1 | 2, users?: UserEntry[]) {
  const at = pc(t, user, users);
  at.services.settings.update({ security: securityDefaults('trust') } as SettingsPatch);
  const weather = { id: 'weather', title: 'Weather' };
  Object.assign(at.services, {
    security: createSecurity(() => at.services), host: { app: { dataDir: at.paths.data } },
    plugins: { list: async () => [weather], get: async () => weather },
  });
  return { ...at, weather: new TestClient(at.server, SCOPE) };
}

/** What autark.on brings the plugin, by the event's name. */
function ears(t: TestContext, at: At, names: string[]) {
  const got: Array<{ event: string; data: unknown }> = [];
  const own = new PluginEars(at.bus, SCOPE, (event, data) => { got.push({ event, data }); }, undefined, new OwnEvents(() => at.services));
  own.hear(names);
  t.after(() => own.close());
  return <T>(name: string): T[] => got.filter((one) => one.event === name).map((one) => one.data as T);
}

/** Otto works in both chats, and Mara in none. */
function work(at: At): AgentActivity[] {
  const run = (runId: string, agentId: string, conversationId?: string): AgentActivity =>
    ({ agentId, runId, note: `step of ${runId}`, startedAt: 5, ...(conversationId ? { conversationId, chats: [conversationId] } : {}) }) as AgentActivity;
  return [run('run_mine', OTTO, at.mine.id), run('run_theirs', OTTO, at.theirs.id), run('run_free', MARA)];
}
/** The chat and the step of the turn in the other CEO's chat, where `told` holds them. */
const tells = (at: At, told: unknown) => [at.theirs.id, 'step of run_theirs'].filter((word) => JSON.stringify(told).includes(word));
const startRuns = (at: At) => {
  for (const [id, conversationId] of [['run_mine', at.mine.id], ['run_theirs', at.theirs.id]] as const) {
    at.services.runs.start({ id, agentId: OTTO, trigger: 'message', conversationId });
  }
};

/** The plugin's code with a turn hook and a tool, and what each ask told it. */
function offering(at: At) {
  const asked: Array<{ kind: string; options?: AskOptions }> = [];
  const offers: PluginOffers = { id: 'weather', title: 'Weather', ...readOffers({ turn: true, tools: [{ name: 'sky', about: 'Says the sky.' }] }) };
  const plugin: PluginCode = {
    offers: () => [offers], onChange: () => () => undefined,
    ask: async (_id, kind, _name, _input, options) => { asked.push({ kind, options }); return 'Rain'; },
  };
  at.services.pluginCode = plugin;
  const tools = new Map<string, ToolDef>();
  new PluginTools(plugin, { register: (tool) => { tools.set(tool.name, tool); }, unregister: (name) => { tools.delete(name); } });
  const plan = (conversationId?: string) =>
    askPlugins(at.services, { agent: { id: OTTO, name: 'Otto' }, conversationId, reason: 'message', unseen: [at.theirs.line], notes: [] });
  return { asked, plan, tool: tools.get('plugin.weather.sky')! };
}

for (const user of [1, 2] as const) {
  const never = user === 1 ? 'forbidden' : 'not_found';

  test(`CEO ${user}: a plugin finds and lists nothing of the other CEO's chat; by its id it gets what the window gets`, async (t) => {
    const at = withPlugin(t, user);
    const [ours, others] = user === 1 ? ['walrus', 'zebra'] : ['zebra', 'walrus'];
    const found = async (text: string) => new Set((await at.weather.call<{ message: Message }[]>('chats.search', { text })).map((hit) => hit.message.conversationId));
    assert.deepEqual([await found(ours), await found(others)], [new Set([at.mine.id]), new Set()]);
    assert.deepEqual(await listed(at.weather), [at.mine.id]);
    startRuns(at);
    assert.deepEqual((await at.weather.call<Run[]>('agents.runs', { id: OTTO })).map((run) => run.id), ['run_mine']);
    at.dispatcher.active = work(at);
    const active = await at.weather.call<AgentActivity[]>('agents.activity');
    assert.deepEqual(active.map((run) => run.runId), ['run_mine', 'run_theirs', 'run_free'], 'that the agent works is no secret');
    assert.deepEqual(tells(at, active), []);
    const media = new MediaService({ services: () => at.services, pdfPages: async () => undefined });
    at.extras.media = media;
    for (const [conversationId, name] of [[at.mine.id, 'order.txt'], [at.theirs.id, 'payroll.txt']] as const) {
      const { id, mime, size } = await at.services.files.put(new TextEncoder().encode(name), name, 'text/plain');
      media.onFileStored({ id, name, mime, size } as FileRef);
      at.chats.send({ conversationId, authorId: 'human', authorKind: 'human', body: name, attachments: [{ fileId: id, name, mime, size }] });
    }
    await media.idle();
    assert.deepEqual((await at.weather.call<MediaInfo[]>('media.list')).map((one) => one.name), ['order.txt']);
    const chat = { conversationId: at.theirs.id };
    for (const [method, params] of [['chats.get', { id: at.theirs.id }], ['messages.list', chat], ['notes.get', chat], ['notes.meta', chat], ['media.list', chat]] as const) {
      const [plugin, window] = [await code(at.weather, method, params), await code(at.window, method, params)];
      assert.deepEqual([plugin, window], user === 1 ? [undefined, undefined] : ['not_found', 'not_found'], method);
    }
  });

  test(`CEO ${user}: a plugin writes in its person's chat and nothing in the other CEO's`, async (t) => {
    const at = withPlugin(t, user);
    const sent = await at.weather.call<Message>('messages.send', { conversationId: at.mine.id, body: 'Rain at noon' });
    assert.deepEqual([sent.conversationId, sent.body], [at.mine.id, 'Rain at noon']);
    await at.weather.call('messages.edit', { id: sent.id, body: 'Rain at one' });
    const { authorId, authorKind, body } = at.chats.message(sent.id)!;
    assert.equal(body, 'Rain at one');
    await at.weather.call('messages.delete', { id: sent.id });
    // A line of the same plugin on the other CEO's own PC, as sync brings it here.
    const line = at.chats.send({ conversationId: at.theirs.id, authorId, authorKind, body: 'Snow' });
    const before = at.chats.messages(at.theirs.id).length;
    assert.equal(await code(at.weather, 'messages.send', { conversationId: at.theirs.id, body: 'Rain at noon' }), never);
    assert.equal(at.chats.messages(at.theirs.id).length, before);
    assert.equal(await code(at.weather, 'messages.edit', { id: line.id, body: 'Sun' }), never);
    assert.equal(await code(at.weather, 'messages.delete', { id: line.id }), never);
    assert.equal(at.chats.message(line.id)?.body, 'Snow');
  });

  test(`CEO ${user}: autark.on brings a plugin nothing of the other CEO's chat`, async (t) => {
    const at = withPlugin(t, user);
    const heard = ears(t, at, ['message.created', 'message.updated', 'conversation.upserted', 'run.upserted', 'agent.activity', 'notify']);
    for (const conversationId of [at.mine.id, at.theirs.id]) {
      const line = at.chats.send({ conversationId, authorId: OTTO, authorKind: 'agent', body: 'done' });
      at.chats.edit(line.id, 'all done', OTTO);
      at.bus.emit('notify', { kind: 'call', title: 'Otto', body: 'rings', conversationId });
    }
    at.bus.emit('notify', { kind: 'info', title: 'Backup', body: 'done' });
    startRuns(at);
    at.bus.emit('agent.activity', { active: work(at) });
    await settle();
    const chats = <T>(name: string, of: (data: T) => string) => [...new Set(heard<T>(name).map(of))];
    for (const name of ['message.created', 'message.updated']) assert.deepEqual(chats<Message>(name, (line) => line.conversationId), [at.mine.id], name);
    assert.deepEqual(chats<{ id: string }>('conversation.upserted', (chat) => chat.id), [at.mine.id]);
    assert.deepEqual(chats<Run>('run.upserted', (run) => run.id), ['run_mine']);
    const notices = heard<{ title: string; conversationId?: string }>('notify');
    assert.ok(notices.some((notice) => notice.title === 'Backup'));
    assert.ok(notices.some((notice) => notice.conversationId === at.mine.id));
    assert.deepEqual(tells(at, notices), []);
    const last = heard<{ active: AgentActivity[] }>('agent.activity').at(-1)!.active;
    assert.deepEqual(last.map((run) => run.runId), ['run_mine', 'run_theirs', 'run_free']);
    assert.deepEqual(tells(at, last), []);
  });

  test(`CEO ${user}: a turn in the other CEO's chat is planned without the plugins, and a tool used there does not name the chat`, async (t) => {
    const at = withPlugin(t, user);
    const { asked, plan, tool } = offering(at);
    assert.equal(plan(at.theirs.id), undefined);
    assert.equal(asked.length, 0);
    assert.equal((await plan(at.mine.id))?.length, 1);
    assert.equal((await plan())?.length, 1);
    asked.length = 0;
    for (const conversationId of [at.mine.id, at.theirs.id]) {
      await tool.run({} as never, { signal: new AbortController().signal, agent: { id: OTTO }, services: at.services, conversationId, taskId: 'tk_1' } as unknown as ToolContext);
    }
    assert.deepEqual(asked.map((one) => one.options?.context), [{ agentId: OTTO, chatId: at.mine.id, taskId: 'tk_1' }, { agentId: OTTO, taskId: 'tk_1' }]);
  });
}

test('with one CEO a plugin finds, hears and writes in every chat', async (t) => {
  const at = withPlugin(t, 1, [FIRST]);
  const heard = ears(t, at, ['message.created', 'agent.activity', 'notify']);
  const { asked, plan } = offering(at);
  for (const word of ['walrus', 'zebra']) assert.ok((await at.weather.call<unknown[]>('chats.search', { text: word })).length, word);
  await at.weather.call('messages.send', { conversationId: at.theirs.id, body: 'Rain at noon' });
  at.bus.emit('notify', { kind: 'call', title: 'Otto', body: 'rings', conversationId: at.theirs.id });
  at.bus.emit('agent.activity', { active: work(at) });
  await settle();
  assert.deepEqual(heard<Message>('message.created').map((line) => line.conversationId), [at.theirs.id]);
  assert.ok(heard<{ conversationId?: string }>('notify').some((notice) => notice.conversationId === at.theirs.id));
  assert.deepEqual(tells(at, heard('agent.activity')), [at.theirs.id, 'step of run_theirs']);
  await plan(at.theirs.id);
  assert.equal(asked.length, 1);
});

test('what a plugin\'s code is told counts as shown to the person of its PC', () => {
  assert.equal(showsPerson(SCOPE), true);
});
