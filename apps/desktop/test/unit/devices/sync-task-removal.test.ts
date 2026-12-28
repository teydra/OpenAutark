// A restored PC reused a task number. Its offline deletion must still identify the task it had; one from an app
// before 0.3.76 names none and leaves a task that began after it.
// Owns: direct and forwarded removals. Never: real PCs or files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TaskRepo } from '../../../src/runtime/tasks/repo.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import type { Wire } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import { isStamp } from '../../../src/shared/stamp.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { AGENT, BEN, company, employee, lines, say, settled } from './ceo-net.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { agent } from '../chat/harness.ts';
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
    const after = a.sync.core.feed.get('tasks', id)!;
    assert.ok(!after.gone && after.l > drop.l, 'it goes out again above the removal, which would win on an older app');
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

const CHAT = '1.1.7';

/** Otto is on both PCs, so a chat with him can begin on either. */
function staffed(...pcs: Pc[]): void {
  for (const { h } of pcs) {
    const row = agent(AGENT, 'Otto', { createdAt: h.clock.now() - 20_000 });
    new AgentRepo(h.db).save(row);
    h.org.add(row);
  }
}

test("an older app's removal leaves a plain chat that began after it", async () => {
  const { net, a, b } = three();
  for (let i = 0; i < 4; i++) await settle();
  net.up = false;
  staffed(a, b);
  b.h.chats.create({ id: CHAT, agentIds: [AGENT], createdBy: 'human', title: 'Paint' });
  b.h.chats.remove(CHAT);
  const drops = (await removals(b, a)).filter(row => row.id === CHAT).map(unnamed);
  assert.deepEqual(drops.map(row => row.k), ['conversations']);
  a.h.clock.advance(10 * MINUTE);
  a.h.chats.create({ id: CHAT, agentIds: [AGENT], createdBy: 'human', title: 'Garden' });
  await a.sync.receive(drops.map(row => ({ ...row, l: a.sync.core.feed.get('conversations', CHAT)!.l + 100 })), b.id);
  a.restart();
  assert.equal(a.h.chats.get(CHAT)?.title, 'Garden');
});

// 'room': a task's removal is pruned after a month, its room's stays. 'both': neither is pruned yet.
for (const what of ['chat', 'room', 'both']) for (const ahead of [100, -100]) {
  test(`what began after the one removed here under its number arrives and stays (${what}, version ${ahead})`, async () => {
    const { net, a, b } = three();
    for (let i = 0; i < 4; i++) await settle();
    net.up = false;
    staffed(a, b);
    b.h.clock.advance(1000);
    const task = what === 'chat' ? undefined : b.h.tasks.create({ title: 'Paint', assigneeKind: 'human', createdBy: 'human' });
    const id = task?.id ?? CHAT;
    if (task) {
      threadOf(b.h.services, id);
      b.h.tasks.remove(id, 'human');
      if (b.h.chats.get(id)) b.h.chats.remove(id);
    } else {
      b.h.chats.create({ id, agentIds: [AGENT], createdBy: 'human', title: 'Paint' });
      b.h.chats.remove(id);
    }
    if (what === 'room') b.h.db.run("DELETE FROM feed WHERE kind = 'tasks' AND id = ?", [id]);
    b.h.db.run("UPDATE feed SET h = '' WHERE id = ? AND gone = 1", [id]); // an app before 0.3.76 noted nothing
    const gone = b.sync.core.feed.get('conversations', id);
    assert.ok(gone?.gone, 'the rig: the chat is removed here');

    // A came back from a backup and gives the number out once more.
    a.h.clock.advance(10 * MINUTE);
    const now = a.h.clock.now();
    if (task) {
      new TaskRepo(a.h.db).insert({ ...task, title: 'Garden', createdAt: now, updatedAt: now });
      threadOf(a.h.services, id);
    } else a.h.chats.create({ id, agentIds: [AGENT], createdBy: 'human', title: 'Garden' });
    const line = a.h.chats.send({ conversationId: id, authorId: 'human', authorKind: 'human', body: 'Roses' });
    const { rows } = await a.sync.core.serve({ who: ['human:ceo', 'human:ceo'] }, b.id);
    const wires = rows.filter(row => row.s && ((['tasks', 'conversations'].includes(row.k) && row.id === id) || (row.k === 'messages' && row.id === line.id)));
    assert.deepEqual(wires.map(row => row.k).sort(), task ? ['conversations', 'messages', 'tasks'] : ['conversations', 'messages']);
    await b.sync.receive(wires.map(row => ({ ...row, l: Math.max(1, gone.l + ahead) })), a.id);
    b.restart();
    assert.equal(b.sync.core.feed.get('conversations', id)?.gone, false);
    assert.ok(b.h.db.get('SELECT 1 FROM messages WHERE id = ? AND conversation_id = ?', [line.id, id]));
    if (task) assert.equal(b.h.tasks.get(id)?.title, 'Garden');
    else assert.equal(b.h.chats.get(id)?.title, 'Garden');
    assert.deepEqual((await removals(b, a)).filter(row => row.id === id), []); // nothing that would take it from A
  });
}

/** The rows of `id` as `from` sends them to another PC of the same person. */
const sent = async (from: Pc, to: Pc, id: string) =>
  (await from.sync.core.serve({ who: ['human:ceo', 'human:ceo'] }, to.id)).rows.filter(row => row.s && row.id === id && ['tasks', 'conversations'].includes(row.k));

for (const relay of [false, true]) {
  test(`a removal that names the task stands, however far ahead the clock was that made it (relay: ${relay})`, async () => {
    const { net, a, b, c } = three();
    for (let i = 0; i < 4; i++) await settle();
    net.up = false;
    b.h.clock.advance(60 * MINUTE);
    const { id } = b.h.tasks.create({ title: 'Paint', assigneeKind: 'human', createdBy: 'human' });
    assert.ok(isStamp(id), 'the rig: a number that can be given out again');
    await c.sync.receive(await sent(b, c, id), b.id);
    const other = threadOf(c.h.services, id).chatRef; // C opens the room by itself
    const room = threadOf(b.h.services, id).chatRef;
    assert.notEqual(other, room, 'the rig: one room, opened twice');
    await a.sync.receive(await sent(b, a, id), b.id);
    assert.equal(a.h.chats.get(id)?.chatRef, room);
    const from = relay ? c : b, late = await sent(from, a, id);
    assert.deepEqual(late.map(row => row.k).sort(), ['conversations', 'tasks']);
    a.h.tasks.remove(id, 'human');
    if (a.h.chats.get(id)) a.h.chats.remove(id);
    a.restart();
    const gone = () => ['tasks', 'conversations'].map(kind => a.sync.core.feed.get(kind, id));
    const before = gone();
    assert.ok(before.every(line => line?.gone));
    await a.sync.receive(late.map(row => ({ ...row, l: 1 })), from.id);
    a.restart();
    assert.equal(a.h.tasks.get(id), undefined);
    assert.equal(a.h.chats.get(id), undefined);
    assert.deepEqual(gone(), before);
  });
}
test('a removal that names a chat also stands against its row from an app that sends no reference', async () => {
  const { net, a, b } = three();
  for (let i = 0; i < 4; i++) await settle();
  net.up = false;
  staffed(a, b);
  a.h.clock.advance(60 * MINUTE);
  a.h.chats.create({ id: CHAT, agentIds: [AGENT], createdBy: 'human', title: 'Paint' });
  const late = (await sent(a, b, CHAT)).map(unnamed).map(row => { const { chat_ref: _ref, ...s } = row.s!; return { ...row, l: 1, s }; });
  await b.sync.receive(late, a.id);
  assert.equal(b.h.chats.get(CHAT)?.title, 'Paint');
  // Named as the removal of the row A holds.
  b.h.chats.remove(CHAT);
  await b.sync.receive(late, a.id);
  b.restart();
  assert.equal(b.h.chats.get(CHAT), undefined);
  assert.ok(b.sync.core.feed.get('conversations', CHAT)?.gone);
});

test("a deleted task's room that another CEO opened later does not come back above the removal", async () => {
  const { net, b, c } = three();
  for (let i = 0; i < 4; i++) await settle();
  net.up = false;
  const { id } = b.h.tasks.create({ title: 'Paint', assigneeKind: 'human', createdBy: 'human' });
  assert.ok(isStamp(id), 'the rig: a number that can be given out again');
  await c.sync.receive(await sent(b, c, id), b.id);
  threadOf(b.h.services, id);
  b.h.tasks.remove(id, 'human');
  if (b.h.chats.get(id)) b.h.chats.remove(id);
  const before = b.sync.core.feed.get('conversations', id);
  assert.ok(before?.gone);
  c.h.clock.advance(10 * MINUTE);
  threadOf(c.h.services, id);
  const late = (await sent(c, b, id)).map(unnamed); // another CEO's PC does not say when the task began
  assert.deepEqual(late.map(row => row.k).sort(), ['conversations', 'tasks']);
  await b.sync.receive(late.map(row => ({ ...row, l: 1 })), c.id);
  b.restart();
  assert.equal(b.h.tasks.get(id), undefined);
  assert.equal(b.h.chats.get(id), undefined);
  assert.deepEqual(b.sync.core.feed.get('conversations', id), before);
});
for (const how of ['older', 'lower', 'wins'] as const) {
  test(`a removal by the company's other PC and the way back of what a member holds (${how})`, async (t) => {
    const { net, make } = company(t, false);
    const host = make('dev_host', 1), other = make('dev_other', 1);
    const seat = make('dev_ben', employee(net, host));
    link(host, seat, BEN);
    await settled();
    const task = host.h.tasks.create({ title: 'Garden', assigneeKind: 'human', assigneeId: BEN, createdBy: 'human' });
    const id = '1.1.70', { createdAt } = task; // a number, as a real company gives it out: only those can come twice
    new TaskRepo(host.h.db).insert({ ...task, id });
    threadOf(host.h.services, id);
    say(host, id, 'Roses');
    await settled();
    const roses = seat.h.chats.messages(id).find(line => line.body === 'Roses')!;
    assert.ok(roses, 'the rig: the task and its room are at Ben');
    const from = () => ['tasks', 'conversations'].map(kind => new KvRepo(seat.h.db).get<string>('sync.origin', `${kind}/${id}`));
    assert.deepEqual(from(), [host.id, host.id]);

    net.up = false;
    link(other, seat, BEN);
    // To a member's PC no app says which task or chat a removal was about.
    const drop = (k: string, key: string): Wire => ({ k, id: key, l: how === 'lower' ? 1 : 1e6, at: createdAt + (how === 'older' ? -10 : 10) * MINUTE, by: other.id, s: null });
    await seat.sync.receive([drop('tasks', id), drop('conversations', id), drop('messages', roses.id)], other.id);
    if (how === 'wins') {
      assert.equal(seat.h.tasks.get(id), undefined);
      assert.deepEqual(from(), [undefined, undefined]);
      return;
    }
    assert.equal(seat.h.tasks.get(id)?.title, 'Garden');
    assert.deepEqual(from(), [host.id, host.id]);

    net.up = true;
    say(seat, id, 'Planted');
    seat.h.tasks.finish(id, { status: 'done', summary: 'Planted' }, 'human');
    await host.sync.catchUp(seat.id);
    await settled();
    assert.deepEqual(lines(host, id), [['human', 'Roses'], [BEN, 'Planted']]);
    assert.equal(host.h.tasks.get(id)?.status, 'done');
  });
}
