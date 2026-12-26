// Where a plugin's line ends: it joins no chat, takes no words from another chat, answers no question put to a person, and its
// client ids are its own, whatever it is called today (rpc/plugin-writes.ts, chat/service.ts send, tasks/reply-answer.ts).
// Owns: these rules over the real server and services. Never: which methods a plugin reaches (plugin-writes.test.ts), or whose a
// task is (plugin-tasks.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { postAsk } from '../../../src/runtime/tasks/human.ts';
import { TestClient } from '../rpc/s1-helpers.ts';
import { plugin, rig } from './plugin-rig.ts';

const ME = 'ext:plugin:weather:Weather';
type Rig = ReturnType<typeof rig>;

const say = (client: TestClient, conversationId: string, more: Record<string, unknown> = {}): Promise<Message> =>
  client.call('messages.send', { conversationId, body: 'Rain at noon', ...more });
const members = (f: Rig, chat: string) => f.db.all<{ member_id: string }>('SELECT member_id FROM members WHERE conversation_id = ? ORDER BY member_id', [chat]).map((row) => row.member_id);
/** Another title or another set of plugins, as after a change in their folders. */
const known = (f: Rig, list: Array<{ id: string; title: string }>) => Object.assign(f.services.plugins!, { list: async () => list });

test('a plugin that writes in a chat joins none: the members stay who they were', async (t) => {
  const f = rig(t);
  const before = members(f, f.chat.id);
  assert.deepEqual(before, ['ag_ava', 'human']);
  const line = await say(f.weather, f.chat.id, { mentions: ['ag_ava'] });
  await say(f.weather, f.chat.id, { replyTo: f.line.id });
  assert.deepEqual([line.authorId, line.authorKind], [ME, 'external']);
  assert.deepEqual(members(f, f.chat.id), before);
  const own = await f.weather.call<TaskView>('tasks.create', { title: 'Water the beds', to: 'ag_ava' });
  await say(f.weather, own.id);
  assert.ok(!members(f, own.id).includes(ME), 'nor the chat of its own task');
});

test('a reply points at a line of its own chat; one of another chat is left out, with every word of it', async (t) => {
  const f = rig(t);
  const other = f.chats.create({ title: 'Kitchen', agentIds: ['ag_ava'], createdBy: 'human' });
  const secret = f.chats.send({ conversationId: other.id, body: 'The oven is broken', authorId: 'human', authorKind: 'human' });
  assert.equal((await say(f.weather, f.chat.id, { replyTo: f.line.id })).replyTo, f.line.id);
  const line = await say(f.weather, f.chat.id, { replyTo: secret.id });
  assert.equal(line.replyTo, undefined);
  const row = JSON.stringify(f.db.get('SELECT * FROM messages WHERE id = ?', [line.id]));
  assert.ok(!row.includes(secret.id) && !row.includes('oven'), row);
});

test('a question put to the person: no line of a plugin answers it, the same line of the person does', async (t) => {
  const f = rig(t);
  const ask = f.tasks.create({
    title: 'Which soil?', assigneeKind: 'human', assigneeId: 'human', createdBy: 'ag_ava', widget: { type: 'choice', question: 'Which soil?', options: ['Peat', 'Loam'] },
  } as never);
  const asked = postAsk(f.services as never, ask.id, 'ag_ava') ?? assert.fail('the ask has no line');
  const before = f.tasks.get(ask.id);
  for (const more of [{ replyTo: asked.id, body: 'Peat' }, { body: 'Peat' }, { replyTo: asked.id, body: '@Ava Peat', mentions: ['ag_ava'] }]) await say(f.weather, asked.conversationId, more);
  assert.deepEqual(f.tasks.get(ask.id), before, 'open, without an answer, still the person\'s');
  await say(f.window, asked.conversationId, { replyTo: asked.id, body: 'Peat' });
  assert.equal(f.tasks.get(ask.id)?.status, 'done', 'the person\'s reply does answer it');
});

test('a client id stays the plugin\'s own after it changed its title: the same call is the same line and the same task', async (t) => {
  const f = rig(t);
  const line = await say(f.weather, f.chat.id, { clientId: 'today' });
  const task = await f.weather.call<TaskView>('tasks.create', { title: 'Water the beds', clientId: 'today' });
  known(f, [{ id: 'weather', title: 'Weather and wind' }]);
  assert.equal((await say(f.weather, f.chat.id)).authorId, 'ext:plugin:weather:Weather and wind', 'the new title is in use');
  assert.equal((await say(f.weather, f.chat.id, { clientId: 'today' })).id, line.id);
  assert.equal((await f.weather.call<TaskView>('tasks.create', { title: 'Water the beds', clientId: 'today' })).id, task.id);
});

test('two folders whose names run into the client id share no row', async (t) => {
  const f = rig(t);
  known(f, [{ id: 'a', title: 'A' }, { id: 'a:b', title: 'AB' }]); // a folder may be called so on macOS and Linux
  const [one, two] = [new TestClient(f.server, plugin('a')), new TestClient(f.server, plugin('a:b'))];
  const lines = [await say(one, f.chat.id, { clientId: 'b:x' }), await say(two, f.chat.id, { clientId: 'x' })];
  assert.notEqual(lines[0]!.id, lines[1]!.id);
  const make = (client: TestClient, clientId: string) => client.call<TaskView>('tasks.create', { title: 'Water the beds', clientId });
  const tasks = [await make(one, 'b:x'), await make(two, 'x'), await make(f.window, 'x'), await make(f.window, 'b:x')];
  assert.equal(new Set(tasks.map(({ id }) => id)).size, 4);
});
