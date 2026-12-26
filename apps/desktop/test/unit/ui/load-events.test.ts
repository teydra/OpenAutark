// What events change while the window reads its lists (store.loadAll) stays: a list the PC read before the event is older.
// A chat made in that moment was missing until the next load (company-room-window.test.mjs waited for it in vain).
// Through the real wiring (lib/store-events.ts); only the connection is a fake.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { allAgents, conversations, loadAll, loadError, messages, tasks } from '../../../src/ui/lib/store.ts';
import { wireEvents } from '../../../src/ui/lib/store-events.ts';

const chat = (id: string, title = id) => ({ id, title, members: [], settings: {}, createdAt: 1, updatedAt: 1, unread: 0, working: [] });
const agent = (id: string, name = id) => ({ id, name });
const line = (id: string, seq: number, body: string) => ({ id, conversationId: 'ch_same', seq, authorId: 'ag_old', authorKind: 'agent', kind: 'text', body, createdAt: seq });
const task = (id: string, rev = 1, title = id) => ({ id, title, rev, status: 'open', assigneeKind: 'agent', assigneeId: 'ag_old', updatedAt: 1 });

const heard = new Map<string, (payload: unknown) => void>();
const tell = (event: string, payload: unknown): void => heard.get(event)!(payload);
let lists: Record<string, unknown[]> = {};
let answer = (): void => {};

Object.assign(rpc, {
  on: (event: string, listener: (payload: unknown) => void) => { heard.set(event, listener); return () => undefined; },
  onOpen: () => () => undefined,
  subscribe: () => undefined,
  unsubscribe: () => undefined,
  call: async (method: string) => {
    const list = lists[method]; // read now, as the PC does; on its way until `answer`
    if (list) { await new Promise<void>((resolve) => { const before = answer; answer = () => { before(); resolve(); }; }); return list; }
    if (method === 'settings.get') return { profile: { name: 'Alex' } };
    if (method === 'ui.state') return { drafts: {} };
    if (method === 'system.info') return {};
    return [];
  },
});
const timer = globalThis.setTimeout; // the day's clock waits for midnight (lib/day-store.ts): it must not keep the test open
(globalThis as { setTimeout: unknown }).setTimeout = (...args: Parameters<typeof timer>) => (timer(...args) as unknown as { unref(): unknown }).unref();
(globalThis as { window?: unknown }).window ??= { addEventListener: () => undefined };
wireEvents();

/** One load; `during` runs once the lists are read and before they are here. */
async function load(during: () => void): Promise<void> {
  answer = () => {};
  const loading = loadAll();
  await new Promise((resolve) => timer(resolve, 5));
  during();
  answer();
  await loading;
  assert.equal(loadError.value, null);
}

test('a chat, a task and an agent that come, change or go while the window loads are as the event said', async () => {
  lists = {
    'chats.list': [chat('ch_same'), chat('ch_named', 'Old name'), chat('ch_gone')],
    'agents.list': [agent('ag_named', 'Old name'), agent('ag_gone')],
    'tasks.list': [task('ta_named', 1, 'Old name'), task('ta_gone')],
  };
  await load(() => {
    tell('conversation.upserted', chat('ch_new'));
    tell('conversation.upserted', chat('ch_named', 'New name'));
    tell('conversation.removed', { id: 'ch_gone' });
    tell('agent.upserted', agent('ag_new'));
    tell('agent.upserted', agent('ag_named', 'New name'));
    tell('agent.removed', { id: 'ag_gone' });
    tell('task.upserted', task('ta_new'));
    tell('task.upserted', task('ta_named', 2, 'New name'));
    tell('task.removed', { id: 'ta_gone' });
  });
  assert.deepEqual(conversations.value.map((one) => [one.id, one.title]), [['ch_same', 'ch_same'], ['ch_named', 'New name'], ['ch_new', 'ch_new']]);
  assert.deepEqual(allAgents.value.map((one) => [one.id, one.name]), [['ag_named', 'New name'], ['ag_new', 'ag_new']]);
  assert.deepEqual(tasks.value.map((one) => [one.id, one.title]).sort(), [['ta_named', 'New name'], ['ta_new', 'ta_new']]);
});

test('a line that changes or goes while the window loads is as its last event said, not as the chat brought it before', async () => {
  lists = { 'chats.list': [chat('ch_same')], 'agents.list': [], 'tasks.list': [] };
  await load(() => {
    tell('conversation.upserted', { ...chat('ch_same'), last: line('m_1', 1, 'being written down') });
    tell('message.updated', line('m_1', 1, 'the words'));
    tell('conversation.upserted', { ...chat('ch_same'), last: line('m_2', 2, 'taken back') });
    tell('message.removed', { id: 'm_2', conversationId: 'ch_same' });
  });
  assert.deepEqual(messages.get('ch_same')?.value.map((one) => [one.id, one.body]), [['m_1', 'the words']]);
});

test('the next load is not told the events of the one before: what went while the connection was away is gone', async () => {
  lists = { 'chats.list': [chat('ch_same')], 'agents.list': [agent('ag_named', 'New name')], 'tasks.list': [] };
  await load(() => undefined);
  assert.deepEqual(conversations.value.map((one) => one.id), ['ch_same']);
  assert.deepEqual(allAgents.value.map((one) => one.id), ['ag_named']);
  assert.deepEqual(tasks.value, []);
});
