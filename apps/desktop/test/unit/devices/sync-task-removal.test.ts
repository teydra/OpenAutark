// A restored PC reused a task number. Its offline deletion must still identify the task it had; one from an app
// before 0.3.76 names none and leaves a task that began after it.
// Owns: direct and forwarded removals. Never: real PCs or files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TaskRepo } from '../../../src/runtime/tasks/repo.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import type { Wire } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import { joinToday, link, makePc, Net, settle, type Pc } from './sync-net.ts';

async function removal(from: Pc, to: Pc, id: string) {
  const { rows } = await from.sync.core.serve({ who: ['human:ceo', 'human:ceo'] }, to.id);
  const drop = rows.find(row => row.k === 'tasks' && row.id === id && !row.s);
  assert.ok(drop);
  return drop;
}

for (const opened of [true, false]) for (const relay of [false, true]) {
  test(`an offline removal leaves the other task with that number (room: ${opened}, relay: ${relay})`, async () => {
    const net = new Net();
    const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b'), c = makePc(net, 'dev_c');
    joinToday(a, b);
    link(b, c);
    link(a, c);
    for (let i = 0; i < 4; i++) await settle();
    net.up = false;
    b.h.clock.advance(5000);
    const task = b.h.tasks.create({ title: 'Paint', assigneeKind: 'human', createdBy: 'human' });
    const { id } = task;
    // A had kept the earlier task from before B restored its counter.
    new TaskRepo(a.h.db).insert({ ...task, title: 'Garden', createdAt: task.createdAt - 5000, updatedAt: task.updatedAt - 5000 });
    const room = opened ? threadOf(a.h.services, id) : undefined;
    if (opened) threadOf(b.h.services, id);
    b.h.tasks.remove(id, 'human');
    b.restart();
    if (relay) {
      await c.sync.receive([await removal(b, c, id)], b.id);
      c.restart();
    }
    const from = relay ? c : b;
    const drop = await removal(from, a, id);
    const before = a.sync.core.feed.get('tasks', id);
    assert.ok(before);
    await a.sync.receive([{ ...drop, l: before.l + 100 }], from.id);
    a.restart();
    assert.equal(a.h.tasks.get(id)?.title, 'Garden');
    assert.deepEqual(a.sync.core.feed.get('tasks', id), before);
    if (room) assert.equal(threadOf(a.h.services, id).chatRef, room.chatRef);
  });
}

test('a third PC with no local copy carries the removal of the shared task', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b'), c = makePc(net, 'dev_c');
  joinToday(a, b);
  link(b, c);
  link(a, c);
  for (let i = 0; i < 4; i++) await settle();
  net.up = false;
  const { id, createdAt } = b.h.tasks.create({ title: 'Paint', assigneeKind: 'human', createdBy: 'human' });
  const task = await b.sync.core.itemOf('tasks', id);
  assert.ok(task);
  await a.sync.receive([task], b.id);
  assert.equal(a.h.tasks.get(id)?.title, 'Paint');
  b.h.tasks.remove(id, 'human');
  await c.sync.receive([await removal(b, c, id)], b.id);
  c.restart();
  const drop = await removal(c, a, id);
  assert.equal(drop.roomTaskAt, createdAt);
  await a.sync.receive([drop], c.id);
  assert.equal(a.h.tasks.get(id), undefined);
});

const MINUTE = 60_000;
const ROOM = ['tasks', 'conversations', 'messages'];

/** As an app before 0.3.76 tells it: nothing in the removal says which task or chat it was. */
const unnamed = ({ roomTaskAt: _task, roomRef: _room, chatRef: _ref, chatCreatedAt: _began, ...wire }: Wire): Wire => wire;

async function removals(from: Pc, to: Pc): Promise<Wire[]> {
  const { rows } = await from.sync.core.serve({ who: ['human:ceo', 'human:ceo'] }, to.id);
  return rows.filter(row => ROOM.includes(row.k) && !row.s);
}

function three() {
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b'), c = makePc(net, 'dev_c');
  joinToday(a, b);
  link(b, c);
  link(a, c);
  return { net, a, b, c };
}

for (const opened of [true, false]) for (const relay of [false, true]) {
  test(`an older app's removal leaves a task that began after it (room: ${opened}, relay: ${relay})`, async () => {
    const { net, a, b, c } = three();
    for (let i = 0; i < 4; i++) await settle();
    net.up = false;
    const task = b.h.tasks.create({ title: 'Paint', assigneeKind: 'human', createdBy: 'human' });
    const { id } = task;
    if (opened) threadOf(b.h.services, id);
    b.h.tasks.remove(id, 'human');
    let drops = (await removals(b, relay ? c : a)).map(unnamed);
    assert.ok(drops.some(drop => drop.k === 'tasks' && drop.id === id));
    if (relay) {
      await c.sync.receive(drops, b.id);
      c.restart();
      drops = await removals(c, a);
      assert.ok(drops.every(row => row.roomTaskAt === undefined)); // C cannot name it either
    }
    // A came back from a backup and gives the number out once more.
    a.h.clock.advance(10 * MINUTE);
    const now = a.h.clock.now();
    new TaskRepo(a.h.db).insert({ ...task, title: 'Garden', createdAt: now, updatedAt: now });
    const room = opened ? threadOf(a.h.services, id) : undefined;
    const line = room && a.h.chats.send({ conversationId: room.id, authorId: 'human', authorKind: 'human', body: 'Roses' });
    const drop = drops.find(row => row.k === 'tasks' && row.id === id)!;
    if (room && line) drops = [drop, { ...drop, k: 'conversations', id: room.id }, { ...drop, k: 'messages', id: line.id }];
    const here = () => drops.map(row => a.sync.core.feed.get(row.k, row.id));
    const before = here();
    const l = 100 + Math.max(...before.map(row => row?.l ?? 0));
    for (let i = 0; i < 2; i++) {
      await a.sync.receive(drops.map(row => ({ ...row, l })), relay ? c.id : b.id);
      a.restart();
    }
    assert.equal(a.h.tasks.get(id)?.title, 'Garden');
    assert.deepEqual(here(), before);
    if (room && line) {
      assert.equal(a.h.chats.get(room.id)?.chatRef, room.chatRef);
      assert.ok(a.h.db.get('SELECT 1 FROM messages WHERE id = ?', [line.id]));
    }
  });
}

for (const behind of [0, 4]) for (const relay of [false, true]) {
  test(`an older app's removal of the task here still counts (clock behind: ${behind} min, relay: ${relay})`, async () => {
    const { net, a, b, c } = three();
    for (let i = 0; i < 4; i++) await settle();
    net.up = false;
    a.h.clock.advance(behind * MINUTE);
    const { id } = a.h.tasks.create({ title: 'Paint', assigneeKind: 'human', createdBy: 'human' });
    await b.sync.receive([await a.sync.core.itemOf('tasks', id)], a.id);
    assert.equal(b.h.tasks.get(id)?.title, 'Paint');
    b.h.tasks.remove(id, 'human');
    let drops = (await removals(b, relay ? c : a)).map(unnamed);
    if (relay) {
      await c.sync.receive(drops, b.id);
      c.restart();
      drops = await removals(c, a);
    }
    await a.sync.receive(drops, relay ? c.id : b.id);
    assert.equal(a.h.tasks.get(id), undefined);
    assert.ok(a.sync.core.feed.get('tasks', id)?.gone);
  });
}
