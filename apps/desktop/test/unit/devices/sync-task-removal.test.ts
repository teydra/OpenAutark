// A restored PC reused a task number. Its offline deletion must still identify the task it had.
// Owns: direct and forwarded removals. Never: real PCs or files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TaskRepo } from '../../../src/runtime/tasks/repo.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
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
