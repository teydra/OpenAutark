// Tests for the chat delivery rules (src/runtime/chat/delivery.ts, C3): who a committed message
// wakes (1:1, @mentions, the top agents of a group, agent messages, external bridge messages with their own rate guard), urgent
// delivery, the wake for a task that waits on the person, kinds that never wake, B-050 K3/K4
// (a room of two addresses the other member for any author, a line to people only wakes no agent,
// a quiet line of any author wakes only the agents it mentions), and when the person is notified
// (agent-only and team rooms never; the chat's level applied centrally).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { Notifications } from '../../../src/runtime/notify/service.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { MemoryLogger } from '../fakes.ts';
import { setReplyMode } from '../../../src/runtime/chat/reply-modes.ts';
import { agent, harness } from './harness.ts';

const T0 = Date.UTC(2026, 9, 17, 9, 0, 0);

/** Tom (lead), Mara and Lin in a group with the person. */
function team(options: Parameters<typeof harness>[0] = {}) {
  const h = harness(options);
  for (const [id, name] of [['ag_tom', 'Tom'], ['ag_mara', 'Mara'], ['ag_lin', 'Lin']]) h.org.add(agent(id, name));
  const chat = h.chats.create({ agentIds: ['ag_tom', 'ag_mara', 'ag_lin'], createdBy: HUMAN_ID, lead: 'ag_tom' });
  h.org.agents.get('ag_mara')!.managerId = 'ag_tom'; // Tom is the one top agent of this group
  h.org.agents.get('ag_lin')!.managerId = 'ag_tom';
  const say = (body: string, extra: Record<string, unknown> = {}) => h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body, ...extra });
  const woken = () => h.dueRows().map((row) => row.agent_id).sort();
  const clear = () => h.db.run('DELETE FROM wakes');
  return { ...h, chat, say, woken, clear };
}

test('1:1: a human message wakes that agent now, keyed to the chat; a second one merges', () => {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Hello' });
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Are you there?' });
  assert.deepEqual(h.wakeRows().map((row) => ({ ...row })), [{ agent_id: 'ag_tom', reason: 'message', conversation_id: chat.id, task_id: null, note: null, due_at: T0 }]);
});

test('group: @mentions wake only the mentioned agents; an un-addressed message wakes the top agent', () => {
  const t = team();
  t.say('@Mara and @Lin, please check the numbers');
  assert.deepEqual(t.woken(), ['ag_lin', 'ag_mara']);
  t.clear();
  t.say('Anyone around?');
  assert.deepEqual(t.woken(), ['ag_tom']);
});

test('external messages never clear the agent loop guard; the person does', () => {
  const t = team({ maxPerMinute: 2 });
  t.chats.send({ conversationId: t.chat.id, authorId: 'ag_tom', body: '@Mara a' });
  t.chats.send({ conversationId: t.chat.id, authorId: 'ag_mara', body: '@Tom b' });
  t.chats.send({ conversationId: t.chat.id, authorId: 'ag_tom', body: '@Mara c' }); // rate → paused
  t.chats.send({ conversationId: t.chat.id, authorId: 'ext:tg:7:Ben (Telegram)', authorKind: 'external', body: 'hello' });
  t.clear();
  t.chats.send({ conversationId: t.chat.id, authorId: 'ag_mara', body: '@Tom d' });
  assert.deepEqual(t.woken(), [], 'still paused after the external message');
  t.say('go on');
  t.clear();
  t.chats.send({ conversationId: t.chat.id, authorId: 'ag_mara', body: '@Tom e' });
  assert.deepEqual(t.woken(), ['ag_tom'], 'the person resets the guard');
});

test('a line in the room of an agent\'s task that waits on the person wakes it for that task; in a group chat it is talk (rebuild tasks P2: no task lives there)', () => {
  const t = team();
  const task = t.tasks.create({ conversationId: t.chat.id, title: 'Book the venue', assigneeKind: 'agent', assigneeId: 'ag_mara', createdBy: HUMAN_ID });
  t.tasks.update(task.id, { status: 'waiting' as const, waitingOn: { on: 'who' as const, who: 'human', why: 'Which date?' } }, 'ag_mara'); // its Waiting line makes its room
  t.clear();
  t.say('@Mara Friday works');
  assert.deepEqual(t.wakeRows().map((row) => [row.agent_id, row.task_id, row.note]), [['ag_mara', null, null]], 'the group\'s line: no task');
  t.clear();
  t.chats.send({ conversationId: task.id, authorId: HUMAN_ID, body: 'Friday works' });
  assert.deepEqual(t.wakeRows().map((row) => [row.agent_id, row.task_id, row.note]), [['ag_mara', task.id, null]], 'in its room: the task');
});

test('status lines, answers and silent messages wake nobody', () => {
  const t = team();
  t.clear();
  t.chats.status(t.chat.id, { type: 'note', text: 'Switched model' });
  t.say('quiet', { silent: true });
  t.say('my answer', { kind: 'answer' });
  assert.deepEqual(t.woken(), []);
});

test('B-050 K4: a quiet message of the person wakes only the agents it @mentions – no 1:1, lead or reply-mode wake, never urgent, never notified', () => {
  const t = team();
  setReplyMode(t.services, t.chat.id, 'ag_lin', 'all', HUMAN_ID);
  t.clear();
  t.say('FYI the client called', { silent: true });
  assert.deepEqual(t.woken(), [], 'neither the lead nor the reply-mode "all" agent');
  t.say('@Mara have a look when you can', { silent: true, priority: 'important' });
  assert.deepEqual(t.woken(), ['ag_mara'], 'only the mentioned agent');
  assert.deepEqual(t.urgent, [], 'quiet wins over important: nothing is steered');
  assert.equal(t.notified.length, 0);

  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const solo = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: solo.id, authorId: HUMAN_ID, body: 'Noted for later', silent: true });
  assert.deepEqual(h.wakeRows(), [], 'a quiet line in a 1:1 wakes nobody');
  h.chats.send({ conversationId: solo.id, authorId: HUMAN_ID, body: '@Tom one thing', silent: true });
  assert.deepEqual(h.wakeRows().map((row) => row.agent_id), ['ag_tom'], 'unless it mentions the agent');
});

test('the person is notified for agent replies; important as important, the @mention of them by an agent as a reply; never for own or system lines; a group names its chat', () => {
  const t = team();
  t.say('Hello @Tom');
  t.chats.status(t.chat.id, { type: 'note', text: 'Renamed' });
  assert.equal(t.notified.length, 0);
  t.chats.send({ conversationId: t.chat.id, authorId: 'ag_tom', body: 'On it.' });
  t.chats.send({ conversationId: t.chat.id, authorId: 'ag_mara', body: '@CEO please sign this' });
  t.chats.send({ conversationId: t.chat.id, authorId: 'ag_lin', body: 'Server is down', priority: 'important' });
  // B-050 K2: in a room of more than two the title is "Author · chat" (the chat as the owner sees it – here derived from the first line).
  assert.deepEqual(t.notified.map((note) => [note.kind, note.title, note.conversationId]), [
    ['reply', 'Tom · Hello @Tom', t.chat.id], ['reply', 'Mara · Hello @Tom', t.chat.id], ['important', 'Lin · Hello @Tom', t.chat.id],
  ]);
});

test('a failing notification never costs the wake', () => {
  const t = team();
  Object.assign(t.services, { notifications: { notify: () => { throw new Error('host gone'); } } });
  t.clear();
  assert.doesNotThrow(() => t.chats.send({ conversationId: t.chat.id, authorId: 'ag_tom', body: '@Mara your turn' }));
  assert.deepEqual(t.woken(), ['ag_mara']);
});

test('with the real notifications: the chat level decides pushes and toasts of messages', () => {
  const t = team();
  const settings = new SettingsStore({ db: t.db, bus: t.bus, clock: t.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  settings.update({ profile: { name: 'Gerd' } });
  const pushed: string[] = [];
  const host = { notify: async (input: { title: string; body: string }) => { pushed.push(input.body); return false; } };
  Object.assign(t.services, {
    settings,
    notifications: new Notifications({ bus: t.bus, host, settings, clock: t.clock, log: new MemoryLogger(), chat: (id) => t.chats.get(id) }),
  });
  const reply = (body: string) => { t.clock.advance(5000); t.chats.send({ conversationId: t.chat.id, authorId: 'ag_tom', body }); };
  const level = (notifications: 'all' | 'mentions' | 'off' | undefined) => t.chats.update(t.chat.id, { settings: { notifications } }, HUMAN_ID);

  reply('plain default');
  reply('@Gerd default mention');
  level('all');
  reply('plain all');
  level('mentions');
  reply('plain mentions');
  reply('@Gerd mentions mention');
  level('off');
  reply('@Gerd off mention');
  // KI-Runde 17.11.2026: an agent's @mention rings only where the chat is set to "Mentions and tasks"
  assert.deepEqual(pushed, ['plain all', '@Gerd mentions mention']);
  const toasts = t.of('notify').map((note) => [note.body, note.toast]);
  assert.deepEqual(toasts, [
    ['plain default', false], ['@Gerd default mention', false], ['plain all', true],
    ['plain mentions', false], ['@Gerd mentions mention', true], ['@Gerd off mention', false],
  ]);
  assert.ok(t.chat.chatRef);
  assert.deepEqual([...new Set(t.of('notify').map((note) => note.chatRef))], [t.chat.chatRef], 'a reply from the notice can name its chat');
});
