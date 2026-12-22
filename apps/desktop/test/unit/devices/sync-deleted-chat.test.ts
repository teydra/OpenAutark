// A chat deleted on one PC of a company stays deleted on all (devices/sync/deleted-chats.ts; 2.1.157, the company room that
// came back): not after a restart, not through a PC that was away and wrote in it since, not through an older app that makes
// the row at each start, not when another PC joins. What a company's first meeting became is not taken back by a fresh one.
// `oldApp` stands for an app up to 0.3.76-beta.2, whose own code is gone from here.
// Owns: these assertions. Never: a real channel or a real older app.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPANY_ROOM_ID, createCompanyRoom } from '../../../src/runtime/chat/company-room.ts';
import { KEEP_GONE_MS, pruneGone } from '../../../src/runtime/devices/sync/prune.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { link, makePc, Net, relink, settle, type Pc } from './sync-net.ts';

const WEEK = 7 * 24 * 60 * 60_000;
const settled = async (): Promise<void> => { for (let i = 0; i < 3; i++) await settle(); };
const rooms = (...pcs: Pc[]): number[] => pcs.map((pc) => pc.h.db.all("SELECT id FROM conversations WHERE json_extract(settings, '$.room') = 1").length);
const line = (pc: Pc, id = COMPANY_ROOM_ID) => pc.sync.core.feed.get('conversations', id);
const setUp = (pc: Pc): void => createCompanyRoom(pc.h.services);
const say = (pc: Pc, body: string, id = COMPANY_ROOM_ID) => pc.h.chats.send({ conversationId: id, authorId: 'human', authorKind: 'human', body });
/** An older app starts: it makes the meeting when it is missing. */
const oldApp = (pc: Pc): void => {
  if (!pc.h.chats.get(COMPANY_ROOM_ID)) pc.h.chats.create({ id: COMPANY_ROOM_ID, title: 'Company room', agentIds: [], createdBy: SYSTEM_ID, settings: { room: true, defaultRoom: true } as never });
};
/** Two PCs of one company with its first meeting on both. */
async function company(...names: string[]): Promise<{ net: Net; pcs: Pc[] }> {
  const net = new Net();
  const pcs = names.map((name) => makePc(net, name));
  setUp(pcs[0]);
  for (const pc of pcs.slice(1)) link(pcs[0], pc);
  await settled();
  assert.deepEqual(rooms(...pcs), pcs.map(() => 1));
  return { net, pcs };
}

test('the meeting deleted on one PC goes on the other and comes back on neither, also after both restart and are set up again', async () => {
  const { net, pcs: [a, b] } = await company('dev_a', 'dev_b');
  say(a, 'Hello');
  await settled();
  b.h.chats.remove(COMPANY_ROOM_ID);
  await settled();
  assert.deepEqual(rooms(a, b), [0, 0]);
  for (const pc of [a, b]) { pc.restart(); setUp(pc); }
  relink(net);
  await settled();
  assert.deepEqual(rooms(a, b), [0, 0], 'the setup asked again makes no second one either');
  assert.equal(a.h.db.all('SELECT id FROM messages WHERE conversation_id = ?', [COMPANY_ROOM_ID]).length, 0);
});

test('a PC that was away for weeks and renamed it and wrote in it since takes the deletion; its other chats come along', async () => {
  const { net, pcs: [a, b, away] } = await company('dev_a', 'dev_b', 'dev_away');
  net.part(a, away);
  a.h.chats.remove(COMPANY_ROOM_ID);
  await settled();
  assert.deepEqual(rooms(a, b, away), [0, 0, 1]);
  away.h.clock.advance(5 * WEEK);
  away.h.chats.update(COMPANY_ROOM_ID, { title: 'Our room' }, 'human');
  for (const body of ['Anyone here?', 'Hello?']) say(away, body);
  away.h.chats.update(COMPANY_ROOM_ID, { title: 'Our own room' }, 'human');
  const other = away.h.chats.create({ title: 'Trip', agentIds: [], createdBy: 'human', settings: { room: true } });
  say(away, 'Packed', other.id);
  assert.ok(line(away)!.l > line(a)!.l, 'its room is the newer line');
  net.together(a, away);
  relink(net);
  await settled();
  assert.deepEqual([a, b, away].map((pc) => Boolean(pc.h.chats.get(COMPANY_ROOM_ID))), [false, false, false]);
  for (const pc of [a, b, away]) {
    assert.equal(pc.h.db.all('SELECT id FROM messages WHERE conversation_id = ?', [COMPANY_ROOM_ID]).length, 0, `${pc.id}: nothing of it is left`);
    assert.equal(pc.h.chats.messages(other.id).length, 1, `${pc.id}: the other meeting is there with its line`);
  }
});

test('an older app that makes the row anew at each start, and changes it, never brings it back; the removal goes out above it', async () => {
  const { pcs: [a, b] } = await company('dev_a', 'dev_b');
  const net = new Net();
  const old = makePc(net, 'dev_old'); // only for its row: what an older app would send
  oldApp(old);
  old.h.chats.update(COMPANY_ROOM_ID, { title: 'Still here' }, 'human');
  const row = (await old.sync.core.itemOf('conversations', COMPANY_ROOM_ID))!;
  a.h.chats.remove(COMPANY_ROOM_ID);
  await settled();
  for (const l of [40, 90]) { // two starts of it
    await a.sync.receive([{ ...row, l, at: a.h.clock.now() + WEEK, by: 'dev_b' }], 'dev_b');
    await settled();
    assert.deepEqual(rooms(a, b), [0, 0]);
    assert.ok(line(a)!.gone && line(a)!.l > l, 'so the older app takes the removal as the newer line');
    assert.equal(line(b)!.l, line(a)!.l, 'and it reached the other PC');
  }
});

test('a PC that made its own meeting and joins: a deleted one stays deleted, a renamed one keeps its name', async () => {
  const { net, pcs: [a, b] } = await company('dev_a', 'dev_b');
  a.h.chats.update(COMPANY_ROOM_ID, { title: 'Kitchen', settings: { everyone: false } }, 'human');
  say(a, 'Moved in');
  await settled();
  const third = makePc(net, 'dev_third');
  third.h.clock.advance(3 * WEEK);
  oldApp(third);
  link(a, third);
  await settled();
  for (const pc of [a, b, third]) {
    assert.deepEqual([rooms(pc), pc.h.chats.get(COMPANY_ROOM_ID)?.title, pc.h.chats.get(COMPANY_ROOM_ID)?.settings.everyone], [[1], 'Kitchen', false], pc.id);
    assert.deepEqual(pc.h.chats.messages(COMPANY_ROOM_ID).filter((message) => message.kind === 'text').map((message) => message.body), ['Moved in'], pc.id);
  }
  a.h.chats.remove(COMPANY_ROOM_ID);
  await settled();
  const fourth = makePc(net, 'dev_fourth');
  fourth.h.clock.advance(6 * WEEK);
  setUp(fourth);
  link(a, fourth);
  await settled();
  assert.deepEqual(rooms(a, b, third, fourth), [0, 0, 0, 0]);
});

test('two fresh ones made apart become one: the older stays, on both', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  setUp(a);
  const made = a.h.chats.get(COMPANY_ROOM_ID)!.createdAt;
  b.h.clock.advance(WEEK);
  setUp(b);
  link(b, a);
  await settled();
  assert.deepEqual(rooms(a, b), [1, 1]);
  assert.deepEqual([a, b].map((pc) => pc.h.chats.get(COMPANY_ROOM_ID)!.createdAt), [made, made]);
});

test('a chat\'s removal is never pruned: a PC back after months still learns of it', async () => {
  const { net, pcs: [a, b, away] } = await company('dev_a', 'dev_b', 'dev_away');
  net.part(a, away);
  a.h.chats.remove(COMPANY_ROOM_ID);
  a.h.chats.create({ title: 'Later', agentIds: [], createdBy: 'human' });
  await settled();
  for (const pc of [a, b]) pruneGone(pc.h.db, { self: () => pc.numbers.self(), devices: () => [] }, pc.h.clock.now() + 4 * KEEP_GONE_MS);
  assert.ok(line(a)?.gone && line(b)?.gone);
  net.together(a, away);
  relink(net);
  await settled();
  assert.deepEqual(rooms(a, b, away), [0, 0, 0]);
});

test('a room an older app kept against its removal goes with the first start of this one; a chat that stands stays', async () => {
  const { net, pcs: [a, b] } = await company('dev_a', 'dev_b');
  const kept = a.h.chats.create({ title: 'Kept', agentIds: [], createdBy: 'human', settings: { room: true } });
  const gone = { ...line(a)!, l: line(a)!.l + 1, gone: true };
  a.sync.core.feed.put('conversations', COMPANY_ROOM_ID, gone); // the older app noted the removal and kept the row
  a.restart();
  assert.equal(a.h.chats.get(COMPANY_ROOM_ID), undefined);
  relink(net);
  await settled();
  assert.equal(a.h.chats.get(COMPANY_ROOM_ID), undefined);
  assert.ok(a.h.chats.get(kept.id));
  assert.equal(line(a)!.gone, true);
  assert.equal(b.h.chats.get(COMPANY_ROOM_ID), undefined);
});

test('a task\'s room that was removed is made again under the same id, and travels', async () => {
  const { pcs: [a, b] } = await company('dev_a', 'dev_b');
  const task = a.h.tasks.create({ title: 'Paint the wall', assigneeKind: 'human', assigneeId: 'human', createdBy: 'human' });
  threadOf(a.h.services, task.id);
  await settled();
  a.h.chats.remove(task.id);
  await settled();
  assert.equal(b.h.chats.get(task.id), undefined);
  threadOf(a.h.services, task.id);
  say(a, 'Which colour?', task.id);
  await settled();
  assert.equal(b.h.chats.messages(task.id).at(-1)?.body, 'Which colour?');
});

test('a person\'s PC that made its own meeting takes the company\'s on joining, and never sends its own', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  a.h.db.run("INSERT INTO people (id, name, status, created_at, updated_at) VALUES ('per_lena0001', 'Lena', 'active', 0, 0)");
  const lena = makePc(net, 'dev_lena');
  setUp(lena); // earlier than the company's
  a.h.clock.advance(WEEK);
  setUp(a);
  a.h.chats.setMembers(COMPANY_ROOM_ID, { add: ['per_lena0001'] }, SYSTEM_ID, { quiet: true });
  const made = a.h.chats.get(COMPANY_ROOM_ID)!.createdAt;
  link(a, lena, 'per_lena0001');
  await settled();
  assert.deepEqual([a, lena].map((pc) => pc.h.chats.get(COMPANY_ROOM_ID)?.createdAt), [made, made]);
  a.h.chats.remove(COMPANY_ROOM_ID);
  await settled();
  assert.deepEqual(rooms(a, lena), [0, 0]);
});
