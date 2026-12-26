// The phone counts unread as the PC does (round 34 D+E): a task's completion news counts for its human giver although the
// line is silent (runtime/chat/task-done-news.ts), reading one of two lines of the same tick leaves the other unread, and a
// deleted line that was the last one read makes nothing unread again.
// Owns: these assertions. Never: a real channel or IndexedDB (the real services, an ordered row list and a map).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../tools/helpers.ts';
import { readRow, TABLES } from '../../../src/runtime/devices/sync/tables.ts';
import { PhoneUnits, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { LocalPage } from '../../../src/ui/pwa/local-page.ts';
import type { FeedPage } from '../../../src/shared/api/methods-receipts.ts';
import { readLocal } from '../../../src/ui/lib/local-store.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { conversationMap, conversations, forgetChat, markRead, messages } from '../../../src/ui/lib/store.ts';
import { dropTask, taskViews } from '../../../src/ui/lib/task-map.ts';

/** A PC, and its phone's page: `pull` gives the named rows as they are on the PC now, in this order. */
async function rig(t: TestContext) {
  const blank = () => {
    for (const id of [...messages.keys()]) forgetChat(id);
    conversations.value = [];
    for (const id of [...taskViews.peek().keys()]) dropTask(id);
  };
  blank();
  readLocal(true);
  t.mock.method(rpc, 'call', async () => ({ ok: true }));
  const h = setup();
  const data = new Map<string, unknown>(), feed: FeedPage['rows'] = [];
  const backend: UnitBackend = {
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
  const units = new PhoneUnits(backend, async ({ after }) => ({ rows: feed.slice(after), next: feed.length, more: false, epoch: 'pc' }));
  const page = new LocalPage(units);
  t.after(() => { page.stop(); readLocal(false); blank(); });
  await page.start();
  const pull = async (...rows: Array<[k: 'conversations' | 'tasks' | 'messages' | 'reads', id: string]>) => {
    for (const [k, id] of rows) {
      const table = TABLES.find((one) => one.name === (k === 'reads' ? 'conversations' : k))!;
      const row = readRow(h.services, table, id, 'dev_self') ?? null;
      // The PC's read marks travel as their own unit, made of the chat's row (devices/sync/kinds/rows.ts).
      feed.push({ k, id, s: k === 'reads' && row ? { reads: table.merged!.part(row) } : row, l: feed.length + 1, at: h.clock.now(), by: 'dev_self' });
    }
    await units.pull();
    await Promise.resolve();
  };
  /** A task's room as it travels: the task, its chat, its lines. */
  const pullTask = (id: string) => pull(['tasks', id], ['conversations', id], ...h.chats.messages(id).map((line) => ['messages', line.id] as ['messages', string]));
  const unread = (id: string) => [h.chats.summary(id).unread, conversationMap.peek().get(id)!.unread];
  return { h, pull, pullTask, unread };
}

const build = { title: 'Build', assigneeId: 'ag_tom', createdBy: 'human' } as const;

test('the giver\'s completion news counts on the phone as on the PC – and once read, on neither', async (t) => {
  const { h, pull, pullTask, unread } = await rig(t);
  const task = h.tasks.create({ ...build, conversationId: h.chat.id });
  h.tasks.finish(task.id, { status: 'done', summary: 'Done' }, 'ag_tom');
  assert.deepEqual(h.chats.messages(task.id).map((line) => [line.meta.status?.type, line.silent]), [['task_done', true]], 'the one line is silent news');
  await pullTask(task.id);
  assert.deepEqual(unread(task.id), [1, 1], 'PC, phone');
  h.chats.markRead(task.id, 'human', h.chats.messages(task.id)[0].seq);
  await pull(['conversations', task.id]);
  assert.deepEqual(unread(task.id), [0, 0], 'PC, phone: read');
});

test('completion news of a task an agent gave is not the owner\'s', async (t) => {
  const { h, pullTask, unread } = await rig(t);
  const task = h.tasks.create({ ...build, createdBy: 'ag_tom', conversationId: h.chat.id });
  h.tasks.finish(task.id, { status: 'done', summary: 'Done' }, 'ag_tom');
  await pullTask(task.id);
  assert.deepEqual(unread(task.id), [0, 0], 'PC, phone');
});

test('a task the owner gave and an agent passed on still tells the owner', async (t) => {
  const { h, pullTask, unread } = await rig(t);
  h.org.add({ ...h.org.require('ag_tom'), id: 'ag_eva', name: 'Eva' });
  const task = h.tasks.create({ ...build, conversationId: h.chat.id });
  await h.tasks.give(task.id, 'ag_eva', 'ag_tom');
  assert.notEqual(h.tasks.get(task.id)!.assignedBy, 'human');
  assert.ok(h.tasks.get(task.id)!.ledger.givers?.includes('human'));
  h.tasks.finish(task.id, { status: 'done', summary: 'Done' }, 'ag_eva');
  await pullTask(task.id);
  const [pc, phone] = unread(task.id);
  assert.ok(pc > 0);
  assert.equal(phone, pc, 'as the PC counts');
});

test('reading the first of two lines of one tick leaves the second unread', async (t) => {
  const { h, pull, unread } = await rig(t);
  const [first, second] = ['first', 'second'].map((body) => h.chats.send({ conversationId: h.chat.id, authorId: 'ag_tom', authorKind: 'agent', body }));
  assert.equal(first.createdAt, second.createdAt);
  h.chats.markRead(h.chat.id, 'human', first.seq);
  await pull(['conversations', h.chat.id], ['messages', first.id], ['messages', second.id]);
  assert.deepEqual(unread(h.chat.id), [1, 1], 'PC, phone');
});

test('the last line read is deleted: what came after it stays unread, what stood before it stays read', async (t) => {
  const { h, pull, unread } = await rig(t);
  const [first, read, next] = ['first', 'read', 'next'].map((body) => {
    h.clock.advance(1000);
    return h.chats.send({ conversationId: h.chat.id, authorId: 'ag_tom', authorKind: 'agent', body });
  });
  h.chats.markRead(h.chat.id, 'human', read.seq);
  await pull(['conversations', h.chat.id], ['messages', first.id], ['messages', read.id], ['messages', next.id], ['reads', h.chat.id]);
  assert.deepEqual(unread(h.chat.id), [1, 1], 'PC, phone');
  h.chats.removeMessage(read.id, 'human');
  await pull(['messages', read.id]); // no new mark comes with it: the phone's still names the line that is gone
  assert.deepEqual(unread(h.chat.id), [1, 1], 'PC, phone');
});

test('reading the second of them here counts over the PC\'s mark on the first', async (t) => {
  const { h, pull, unread } = await rig(t);
  const [first, second] = ['first', 'second'].map((body) => h.chats.send({ conversationId: h.chat.id, authorId: 'ag_tom', authorKind: 'agent', body }));
  h.chats.markRead(h.chat.id, 'human', first.seq);
  await pull(['conversations', h.chat.id], ['messages', first.id], ['messages', second.id], ['reads', h.chat.id]);
  assert.equal(unread(h.chat.id)[1], 1, 'the reads unit of the PC names the first line');
  await markRead(h.chat.id);
  await Promise.resolve();
  assert.equal(unread(h.chat.id)[1], 0, 'the phone\'s count clears at once');
});

test('a step\'s end in its quest\'s room counts, also when the step\'s row comes after its line', async (t) => {
  const { h, pull, unread } = await rig(t);
  const quest = h.tasks.create({ ...build, title: 'Quest', kind: 'quest', conversationId: h.chat.id });
  const step = h.tasks.create({ ...build, parentId: quest.id });
  h.tasks.finish(step.id, { status: 'done', summary: 'Done' }, 'ag_tom');
  const done = h.chats.messages(quest.id).filter((line) => line.meta.status?.type === 'task_done');
  assert.equal(done[0]?.taskId, step.id);
  await pull(['tasks', quest.id], ['conversations', quest.id], ...h.chats.messages(quest.id).map((line) => ['messages', line.id] as ['messages', string]));
  await pull(['tasks', step.id]);
  const [pc, phone] = unread(quest.id);
  assert.ok(pc > 0);
  assert.equal(phone, pc, 'as the PC counts');
});
