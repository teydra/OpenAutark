// A task reading can follow a cancellation. A second request is not permission to post the first.
// Owns: the bubble's decision through isolated Tasks placement; never runs a helper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { spokenCommand } from '../../../src/runtime/calls/spoken-command.ts';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { agent, harness } from '../chat/harness.ts';

const chats = ['Thomas', 'Clara'].map((name) => ({
  id: name, title: name, displayTitle: name, settings: {}, unread: 0, openTasks: 0,
  members: [{ memberId: 'human', kind: 'human' }, { memberId: 'ag_' + name, kind: 'agent' }],
})) as unknown as ConversationSummary[];

test('a task after a cancelled call never puts the withdrawn order in a helper queue', async () => {
  const h = harness();
  h.org.add(agent('ag_helper', 'Helper', { template: 'manager' }));
  Object.assign(h.services, { settings: { get: () => ({ day: { aiHelps: true }, profile: { timezone: 'UTC' } }) } });
  const back = [{ at: 3, text: 'Call Thomas. ' }, { at: 2, text: 'Never mind. ' }];
  const words = 'Call Thomas. Never mind. Buy milk.';
  let posts = 0;
  async function hear(text: string, final: boolean) {
    const reply = await spokenCommand(h.services, { words: text, places: true, tasksDestination: true, final }, chats, new Set(),
      async () => ({ want: 'task', sure: .98, done: true, back: text === words ? back : undefined }));
    if ((reply.kind === 'note' || reply.kind === 'send' || (reply.kind === 'more' && reply.done)) && !reply.to && !reply.hold) {
      const result = await addLine(h.services, { text: reply.text, clientId: 'proof-' + ++posts, from: 'phone' }, HUMAN_ID);
      for (const task of result.tasks) await h.tasks.placed(task.id);
    }
    return reply;
  }
  const pause = await hear(words, false);
  assert.equal(h.wakeRows().length, 0, JSON.stringify(pause));
  assert.deepEqual(pause, { kind: 'more' });
  assert.deepEqual(await hear(words, true), { kind: 'request', text: words });
  assert.equal(posts, 0);
  assert.equal((await hear('Buy milk.', false)).kind, 'note');
  assert.equal(posts, 1);
  assert.ok(h.wakeRows().some((row) => row.agent_id === 'ag_helper'));
});

test('a different task or note reading cannot auto-send the cancellation either', async () => {
  const { services } = harness();
  const examples = [
    'Ruft Thomas an. Nein, lass es. Milch kaufen.',
    'Call Thomas. Never mind, buy milk.',
    'Call Thomas. Never mind buy milk.',
    'Call Thomas. No. Buy milk.',
    'Call Thomas. No.',
    'Talk to Thomas. Never mind. Buy milk.',
    'Call Thomas. Never mind buy milk. And bread.',
    'Call Thomas. Nevermind buy milk.',
    'Call Thomas never mind. Buy milk.',
    'Call Thomas never mind buy milk',
    'Ruf Thomas an vergiss es Milch kaufen',
    'Join Thomas. Never mind. Buy milk.',
    'Llama a Thomas. Olvídalo. Compra leche.',
    'Call Thomas. Never mind. Buy milk and write the full shopping list for the party this evening with the amount we need of each ingredient and the names of all our guests.',
  ];
  for (const words of examples) for (const locked of [false, true]) for (const want of ['note', 'task'] as const) {
    for (const final of [false, true]) {
      const result = await spokenCommand(services, { words, places: true, tasksDestination: true, locked, final }, chats, new Set(),
        async () => ({ want, sure: .99, done: true, risk: 'none' }));
      assert.deepEqual(result, final ? { kind: 'request', text: words } : { kind: 'more' }, want + ': ' + words);
    }
  }
});

test('the explicit end, send to Tasks, and an addressed quotation still use their chosen destination', async () => {
  const { services } = harness();
  const text = 'Call Thomas. Never mind. Buy milk.';
  const input = { places: true, tasksDestination: true, final: true };
  const task = async () => ({ want: 'task' as const, sure: .98, done: true });
  const end = await spokenCommand(services, { ...input, words: text + ' Mission complete' }, chats, new Set(), task);
  assert.deepEqual(end, { kind: 'send', text: text.slice(0, -1) });
  const tasks = await spokenCommand(services, { ...input, words: text + ' Send to task.' }, chats, new Set(), task,
    async () => ({ order: 'task', words: 'Send to task.', sure: 1 }));
  assert.deepEqual(tasks, { kind: 'note', text, tasks: true, done: true });
  const words = 'Tell Clara exactly: “' + text + '”';
  const address = await spokenCommand(services, { ...input, words }, chats, new Set(),
    async (ask) => ({ want: 'tell', sure: .99, place: ask.places.find((p) => p.id === 'Clara') }));
  assert.ok(address.kind === 'note' && address.to?.id === 'Clara' && address.text === words, JSON.stringify(address));
});

test('a confirmed send at the end can send the cancelled words as dictation', async () => {
  const { services } = harness();
  const text = 'Call Thomas. Never mind. Buy milk.';
  const words = text + ' Send it.';
  for (const closingOnly of [false, true]) {
    const reply = await spokenCommand(services, { words, final: true, closingOnly }, chats, new Set(),
      async () => ({ want: 'task', sure: .99, done: true }), async () => ({ order: 'send', words: 'Send it.', sure: 1 }));
    assert.deepEqual(reply, closingOnly ? { kind: 'send', text, closing: true } : { kind: 'note', text, done: true });
  }
});

test('unpunctuated words after cancellation survive a stop, but a cancellation alone still stops', async () => {
  const { services } = harness();
  const stop = (words: string) => spokenCommand(services, { words, places: true, final: true }, chats, new Set(),
    async () => ({ want: 'stop', sure: .99 }));
  for (const text of ['Call Thomas never mind buy milk', 'Call Thomas. No. Buy milk.', 'Ruf Thomas an vergiss es Milch kaufen']) {
    assert.deepEqual(await stop(text), { kind: 'stop', text });
  }
  assert.deepEqual(await stop('Call Thomas. Never mind.'), { kind: 'stop' });
});

test('answering whom to tell does not replace the original quotation with the answer', async () => {
  const { services } = harness();
  const text = 'Tell Clara exactly: “Call Thomas. Never mind. Buy milk.”';
  const reply = await spokenCommand(services, { words: 'Clara', places: true, final: true,
    asked: { action: 'tell', text, among: ['Thomas', 'Clara'] } }, chats, new Set());
  assert.ok(reply.kind === 'send' && reply.to?.id === 'Clara' && reply.text === text, JSON.stringify(reply));
});
