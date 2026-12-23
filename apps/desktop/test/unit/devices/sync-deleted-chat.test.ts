// A chat deleted on one PC of a company stays deleted on all (devices/sync/deleted-chats.ts; 2.1.157, the company room that
// came back): not after a restart, not through a PC that was away and wrote in it since, not through an older app that makes
// the row at each start, not when another PC joins. What a company's first meeting became is not taken back by a fresh one.
// A member's PC that also holds the person's own company keeps that company's first meeting apart from the employer's, which
// has the same id (devices/sync/own-room.ts); a PC that is only their seat takes the employer's.
// `oldApp` stands for an app up to 0.3.76-beta.2, whose own code is gone from here.
// Owns: these assertions. Never: a real channel or a real older app.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPANY_ROOM_ID, createCompanyRoom } from '../../../src/runtime/chat/company-room.ts';
import { KEEP_GONE_MS, pruneGone } from '../../../src/runtime/devices/sync/prune.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { joinToday, link, makePc, Net, record, relink, settle, unitsIn, type Pc } from './sync-net.ts';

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
const LENA = 'per_lena0001';
/** What stands in the first meeting of each, as 'author: words'; undefined where it is not. */
const said = (pc: Pc): string[] | undefined => (pc.h.chats.get(COMPANY_ROOM_ID)
  ? pc.h.chats.messages(COMPANY_ROOM_ID).filter((message) => message.kind === 'text').map((message) => `${message.authorId}: ${message.body}`) : undefined);
const agent = (pc: Pc, id: string, template: string | null = null): void => {
  pc.h.db.run("INSERT INTO agents (id, name, avatar, template, created_by, created_at, updated_at) VALUES (?, ?, '{}', ?, 'human', 1, 1)", [id, id, template]);
};
/** The company Lena joins: its first meeting with a line, everyone in it. */
function employer(net: Net): Pc {
  const a = makePc(net, 'dev_a');
  a.h.db.run("INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)", [LENA]);
  a.h.clock.advance(WEEK);
  setUp(a);
  say(a, 'Welcome');
  a.h.chats.setMembers(COMPANY_ROOM_ID, { add: [LENA] }, SYSTEM_ID, { quiet: true });
  return a;
}
/** A PC of Lena's own company (an agent of hers) with its first meeting and what she wrote in it, some time before she joins one. */
function ownPc(net: Net, id = 'dev_lena'): Pc {
  const pc = makePc(net, id);
  agent(pc, 'ag_hers');
  setUp(pc);
  say(pc, 'Private');
  pc.h.clock.advance(WEEK);
  return pc;
}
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

test('a member\'s PC with a company of their own keeps that one\'s meeting: nothing comes in, nothing goes out, no deletion reaches it', async () => {
  const net = new Net();
  const [a, lena] = [employer(net), ownPc(net)];
  link(a, lena, LENA);
  await settled();
  assert.deepEqual([said(a), said(lena)], [['human: Welcome'], ['human: Private']]);
  lena.h.clock.advance(60_000);
  say(lena, 'Private too');
  lena.h.chats.update(COMPANY_ROOM_ID, { title: 'My room' }, 'human');
  a.h.clock.advance(WEEK);
  say(a, 'Anyone?');
  a.h.chats.update(COMPANY_ROOM_ID, { title: 'Everybody' }, 'human');
  const other = a.h.chats.create({ title: 'Project', agentIds: [], createdBy: 'human', settings: { room: true } });
  a.h.chats.setMembers(other.id, { add: [LENA] }, SYSTEM_ID, { quiet: true });
  await settled();
  say(lena, 'I am in', other.id);
  await settled();
  assert.deepEqual([said(a), a.h.chats.get(COMPANY_ROOM_ID)?.title], [['human: Welcome', 'human: Anyone?'], 'Everybody']);
  assert.deepEqual([said(lena), lena.h.chats.get(COMPANY_ROOM_ID)?.title], [['human: Private', 'human: Private too'], 'My room']);
  assert.equal(a.h.chats.messages(other.id).at(-1)?.body, 'I am in', 'the company\'s other chats work as ever');
  lena.h.db.run("DELETE FROM agents WHERE id = 'ag_hers'"); // what showed it goes later: the meeting is hers all the same
  a.h.chats.remove(COMPANY_ROOM_ID);
  await settled();
  lena.restart();
  relink(net);
  await settled();
  assert.deepEqual([said(a), said(lena)], [undefined, ['human: Private', 'human: Private too']]);
  lena.repo.upsert({ ...lena.repo.get('dev_a')!, status: 'revoked', revokedAt: lena.h.clock.now() }); // she leaves that company
  say(lena, 'Alone again');
  assert.equal(said(lena)?.at(-1), 'human: Alone again');
});

test('a meeting an app before this one mixed stays as it is: nothing more goes to the company or comes from it, and no deletion', async () => {
  const net = new Net();
  const [a, lena] = [employer(net), ownPc(net)];
  // What that app left: the meeting marked as the company's, one of its lines among hers.
  new KvRepo(lena.h.db).set('sync.origin', `conversations/${COMPANY_ROOM_ID}`, 'dev_a', 0);
  const theirs = lena.h.chats.send({ conversationId: COMPANY_ROOM_ID, authorId: 'owner', authorKind: 'human', body: 'Old line of the company' });
  lena.sync.core.feed.put('messages', theirs.id, { l: 1, at: 1, by: 'dev_a' });
  const before = said(lena)!;
  assert.equal(before.length, 2);
  link(a, lena, LENA);
  await settled();
  say(lena, 'Private too');
  say(a, 'Anyone?');
  await settled();
  assert.deepEqual([said(a), said(lena)], [['human: Welcome', 'human: Anyone?'], [...before, 'human: Private too']]);
  await lena.sync.receive([{ k: 'messages', id: theirs.id, l: 1e6, at: 1e6, by: 'dev_a', s: null }], 'dev_a');
  a.h.chats.remove(COMPANY_ROOM_ID);
  await settled();
  assert.deepEqual([said(a), said(lena)], [undefined, [...before, 'human: Private too']]);
});

test('the company\'s meeting does not come into theirs through another PC of the person either, nor its deletion', async () => {
  const net = new Net();
  const [a, lena] = [employer(net), ownPc(net)];
  link(a, lena, LENA);
  await settled();
  const second = makePc(net, 'dev_lena2'); // new, and in the company first: it holds the company's meeting
  link(a, second, LENA);
  await settled();
  assert.deepEqual(said(second), ['owner: Welcome']);
  net.part(a, lena);
  link(lena, second);
  await settled();
  say(second, 'Hello all');
  say(lena, 'Private too');
  await settled();
  assert.deepEqual(said(a), ['human: Welcome', `${LENA}: Hello all`]);
  assert.deepEqual(said(second), ['owner: Welcome', 'human: Hello all']);
  assert.deepEqual(said(lena), ['human: Private', 'human: Private too']);
  a.h.chats.remove(COMPANY_ROOM_ID);
  await settled();
  assert.deepEqual([said(a), said(lena)], [undefined, ['human: Private', 'human: Private too']]);
});

test('between the person\'s own PCs their own meeting goes on, and its deletion takes the company\'s from none of them', async () => {
  const net = new Net();
  const [a, lena] = [employer(net), ownPc(net)];
  link(a, lena, LENA);
  const seat = makePc(net, 'dev_seat');
  link(a, seat, LENA);
  await settled();
  const own = makePc(net, 'dev_own', { user: lena.device.user }); // a second PC of the person's own company; it joined the employer as well
  link(lena, own);
  await settled();
  link(a, own, LENA);
  link(lena, seat);
  await settled();
  say(own, 'From the other one');
  await settled();
  assert.deepEqual([lena, own].map(said), [['human: Private', 'human: From the other one'], ['human: Private', 'human: From the other one']]);
  assert.deepEqual([a, seat].map(said), [['human: Welcome'], ['owner: Welcome']]);
  own.h.chats.remove(COMPANY_ROOM_ID);
  await settled();
  assert.deepEqual([a, lena, own, seat].map(said), [['human: Welcome'], undefined, undefined, ['owner: Welcome']]);
});

test('a person who deleted the meeting of their own company does not get the employer\'s in its place', async () => {
  const net = new Net();
  const [a, lena] = [employer(net), ownPc(net)];
  lena.h.chats.remove(COMPANY_ROOM_ID);
  link(a, lena, LENA);
  await settled();
  say(a, 'Anyone?');
  await settled();
  assert.equal(said(lena), undefined);
  assert.equal(lena.h.db.all('SELECT id FROM messages WHERE conversation_id = ?', [COMPANY_ROOM_ID]).length, 0);
});

test('a PC that is only the person\'s seat takes the company\'s meeting, also over a local one with lines, and loses it with the company\'s', async () => {
  const net = new Net();
  const a = employer(net);
  agent(a, 'ag_company'); // older than the link, and there before the meeting
  a.h.chats.setMembers(COMPANY_ROOM_ID, { remove: [LENA] }, SYSTEM_ID, { quiet: true });
  const lena = makePc(net, 'dev_lena');
  agent(lena, 'ag_seed', 'manager'); // the first-run Manager, nobody wrote with it
  oldApp(lena);
  say(lena, 'Local before');
  lena.h.clock.advance(60_000);
  link(a, lena, LENA);
  await settled();
  say(lena, 'Local after');
  await settled();
  assert.deepEqual(said(a), ['human: Welcome'], 'her local lines stay local');
  a.h.clock.advance(WEEK);
  a.h.chats.setMembers(COMPANY_ROOM_ID, { add: [LENA] }, SYSTEM_ID, { quiet: true }); // as everyone is added after the update
  await settled();
  lena.h.clock.advance(2 * WEEK);
  say(a, 'Now everyone');
  say(lena, 'Hello all');
  await settled();
  assert.deepEqual(said(a), ['human: Welcome', 'human: Now everyone', `${LENA}: Hello all`]);
  assert.ok(said(lena)?.includes('owner: Now everyone'));
  a.h.chats.remove(COMPANY_ROOM_ID);
  await settled();
  assert.deepEqual([said(a), said(lena)], [undefined, undefined]);
});

test('a meeting of theirs an older app kept against the company\'s deletion stays with the first start of this one, on their other PCs too', async () => {
  const net = new Net();
  const [a, lena] = [employer(net), ownPc(net)];
  // What that app left: the two mixed, the company's deletion noted (which took the mark), the row still there.
  const theirs = lena.h.chats.send({ conversationId: COMPANY_ROOM_ID, authorId: 'owner', authorKind: 'human', body: 'Old line of the company' });
  lena.sync.core.feed.put('messages', theirs.id, { l: 1, at: 1, by: 'dev_a' });
  link(a, lena, LENA);
  net.part(a, lena);
  a.h.chats.remove(COMPANY_ROOM_ID);
  new KvRepo(lena.h.db).delete('sync.own_room', COMPANY_ROOM_ID);
  lena.sync.core.feed.put('conversations', COMPANY_ROOM_ID, { l: 1e6, at: 1e6, by: 'dev_a', gone: true });
  const before = said(lena)!;
  lena.restart();
  assert.deepEqual(said(lena), before);
  assert.deepEqual([line(lena)!.gone, line(lena)!.by], [false, 'dev_lena'], 'the noted removal is no longer said to anyone');
  net.together(a, lena);
  relink(net);
  await settled();
  const second = makePc(net, 'dev_lena2', { user: lena.device.user });
  link(lena, second);
  await settled();
  assert.deepEqual([said(a), said(lena), said(second)], [undefined, before, before]);
  second.h.chats.remove(COMPANY_ROOM_ID); // her own deletion counts, also for a PC whose older app kept the row
  await settled();
  assert.deepEqual([said(lena), said(second)], [undefined, undefined]);
});

test('the company\'s meeting an older app kept against its deletion goes with the first start of this one, also beside a company of their own', async () => {
  const net = new Net();
  const a = employer(net);
  const lena = makePc(net, 'dev_lena');
  agent(lena, 'ag_hers');
  setUp(lena); // hers, never used: it gives way
  lena.h.clock.advance(WEEK);
  a.h.chats.update(COMPANY_ROOM_ID, { title: 'Everybody' }, 'human');
  link(a, lena, LENA);
  await settled();
  lena.h.clock.advance(60_000);
  say(lena, 'Hello all');
  await settled();
  net.part(a, lena);
  a.h.chats.remove(COMPANY_ROOM_ID);
  new KvRepo(lena.h.db).delete('sync.origin', `conversations/${COMPANY_ROOM_ID}`);
  lena.sync.core.feed.put('conversations', COMPANY_ROOM_ID, { l: 1e6, at: 1e6, by: 'dev_a', gone: true });
  lena.restart();
  assert.equal(said(lena), undefined);
});

test('what a person wrote in their own meeting on a PC that was away while another of theirs joined never reaches the company through that one', async () => {
  const net = new Net();
  const a = employer(net);
  const lena = makePc(net, 'dev_lena');
  agent(lena, 'ag_hers');
  setUp(lena);
  lena.h.clock.advance(WEEK);
  link(a, lena, LENA);
  await settled();
  assert.deepEqual(said(lena), ['owner: Welcome'], 'hers was never used: it gave way');
  const second = makePc(net, 'dev_lena2', { user: lena.device.user }); // the same company of hers, away since before that
  agent(second, 'ag_hers');
  setUp(second);
  second.h.clock.advance(2 * WEEK);
  say(second, 'Private');
  const trip = second.h.chats.create({ title: 'Trip', agentIds: [], createdBy: 'human' });
  // It knows the company's PC from the lists alone, dated when the company added that one.
  net.part(a, second);
  second.repo.upsert(record('dev_a', { joinedAs: 'employee', pairedAt: 1000 }));
  second.h.db.run("UPDATE devices SET added_at = paired_at WHERE id = 'dev_a'");
  link(lena, second);
  await settled();
  assert.equal(lena.h.chats.get(trip.id)?.title, 'Trip', 'the two do exchange');
  a.h.clock.advance(3 * WEEK);
  lena.h.clock.advance(4 * WEEK);
  say(a, 'Anyone?');
  await settled();
  say(lena, 'Me');
  say(second, 'Private too');
  await settled();
  assert.deepEqual(said(a), ['human: Welcome', 'human: Anyone?', `${LENA}: Me`]);
  assert.deepEqual(said(lena), ['owner: Welcome', 'owner: Anyone?', 'human: Me']);
  assert.deepEqual(said(second), ['human: Private', 'human: Private too']);
  second.h.chats.remove(COMPANY_ROOM_ID);
  await settled();
  assert.deepEqual([a, lena, second].map((pc) => said(pc)?.length), [3, 3, undefined], 'nor does its deletion');
});

test('a PC that joins today keeps the person\'s own meeting too, although the company\'s PCs are older than all of theirs', async () => {
  const net = new Net();
  const a = employer(net);
  const lena = makePc(net, 'dev_lena');
  agent(lena, 'ag_hers');
  lena.h.db.run('UPDATE agents SET created_at = ?', [lena.h.clock.now()]);
  setUp(lena);
  say(lena, 'Private');
  lena.h.clock.advance(WEEK);
  joinToday(a, lena, LENA);
  relink(net);
  await settled();
  say(lena, 'Private too');
  say(a, 'Anyone?');
  await settled();
  assert.deepEqual(said(a), ['human: Welcome', 'human: Anyone?']);
  assert.deepEqual(said(lena), ['human: Private', 'human: Private too']);
});

test('a PC that joins today as the person\'s seat only takes the company\'s meeting', async () => {
  const net = new Net();
  const a = employer(net);
  const lena = makePc(net, 'dev_lena');
  agent(lena, 'ag_seed', 'manager'); // the first-run Manager, nobody wrote with it
  setUp(lena);
  say(lena, 'Local before');
  lena.h.clock.advance(60_000);
  joinToday(a, lena, LENA);
  relink(net);
  await settled();
  lena.h.clock.advance(60_000);
  say(lena, 'Hello all');
  await settled();
  assert.deepEqual(said(a), ['human: Welcome', `${LENA}: Hello all`]);
  assert.ok(said(lena)?.includes('owner: Welcome'));
});

/** Lena's first PC, only her seat, is in the company; `second`, which holds something already, is added from that one (My ID). */
async function addedFromHers(net: Net, a: Pc, second: Pc): Promise<Pc> {
  const first = makePc(net, 'dev_seat');
  joinToday(a, first, LENA);
  relink(net);
  await settled();
  assert.deepEqual(said(first), ['owner: Welcome']);
  joinToday(a, second, LENA, { by: first, mine: [first] });
  link(first, second);
  relink(net);
  await settled();
  return first;
}

test('a PC with a company of the person\'s own that is added from their seat keeps its own meeting, and the company sees none of it', async () => {
  const net = new Net();
  const a = employer(net);
  const second = makePc(net, 'dev_lena');
  second.h.clock.advance(WEEK);
  agent(second, 'ag_hers');
  second.h.db.run('UPDATE agents SET created_at = ?', [second.h.clock.now()]);
  setUp(second);
  say(second, 'Private');
  second.h.clock.advance(WEEK);
  const first = await addedFromHers(net, a, second);
  say(second, 'Private too');
  say(a, 'Anyone?');
  await settled();
  assert.deepEqual(said(a), ['human: Welcome', 'human: Anyone?']);
  assert.deepEqual(said(first), ['owner: Welcome', 'owner: Anyone?']);
  assert.deepEqual(said(second), ['human: Private', 'human: Private too']);
});

test('a second seat that is added from the person\'s first one takes the company\'s meeting', async () => {
  const net = new Net();
  const a = employer(net);
  const second = makePc(net, 'dev_lena');
  second.h.clock.advance(WEEK);
  setUp(second);
  say(second, 'Local before');
  second.h.chats.update(COMPANY_ROOM_ID, { title: 'My room' }, 'human');
  second.h.clock.advance(WEEK);
  const first = await addedFromHers(net, a, second);
  say(second, 'Hello all');
  await settled();
  assert.deepEqual(said(a), ['human: Welcome', `${LENA}: Hello all`]);
  assert.deepEqual(said(first), ['owner: Welcome', 'human: Hello all']);
  assert.ok(said(second)?.includes('owner: Welcome'));
  assert.deepEqual([a, first].map((pc) => pc.h.chats.get(COMPANY_ROOM_ID)?.title), Array(2).fill(a.h.chats.get(COMPANY_ROOM_ID)!.title));
  assert.notEqual(first.h.chats.get(COMPANY_ROOM_ID)?.title, 'My room');
  // A PC that asks from the start (a new one, or one restored from a backup) gets no more of it, the company's or hers.
  for (const [asker, who] of [['dev_a', 'human:ceo'], ['dev_seat', `${LENA}:member`]]) {
    const page = await second.sync.core.serve({ who: [who, `${LENA}:member`] }, asker);
    const bodies = unitsIn({ params: page }, 'messages').map((row) => row?.body);
    assert.ok(bodies.includes('Hello all') && !bodies.includes('Local before'), `${asker} gets ${bodies.join(', ')}`);
  }
});

test('the old local meeting a seat with an older app sends does not reach the company through the person\'s other PC', async () => {
  const net = new Net();
  const a = employer(net);
  const second = makePc(net, 'dev_lena');
  second.h.clock.advance(WEEK);
  setUp(second);
  const old = say(second, 'Local before');
  second.h.clock.advance(WEEK);
  const first = await addedFromHers(net, a, second);
  const { user, device } = first.numbers.self();
  first.h.db.run('UPDATE devices SET user_n = ?, n = ? WHERE self = 1', [user, device]);
  first.h.db.run('UPDATE devices SET user_n = ?, added_at = ? WHERE id = ?', [user, second.h.clock.now(), second.id]);
  const sent = (id: string, body: string, at: number) => ({ k: 'messages', id, l: 5, at, by: second.id, s: { ...second.h.db.get<Record<string, unknown>>('SELECT * FROM messages WHERE id = ?', [old.id]), id, body, created_at: at } });
  await first.sync.receive([sent(old.id, 'Local before', second.h.clock.now() - WEEK), sent(`${old.id}9`, 'After', second.h.clock.now() + 1)], second.id);
  await settled();
  assert.deepEqual(said(first), ['owner: Welcome', 'human: After']);
  assert.deepEqual(said(a), ['human: Welcome', `${LENA}: After`]);
});

test('what a person wrote in the local meeting of a PC that is only their seat, before they joined, never goes to the company', async () => {
  const net = new Net();
  const a = employer(net); // she is a member of its meeting from the start
  const lena = makePc(net, 'dev_lena');
  setUp(lena);
  say(lena, 'Local before');
  lena.h.clock.advance(60_000);
  link(a, lena, LENA);
  await settled();
  relink(net);
  await settled();
  lena.h.clock.advance(60_000);
  say(lena, 'Hello all');
  await settled();
  assert.deepEqual(said(a), ['human: Welcome', `${LENA}: Hello all`]);
});

/** The words `asker` gets out of the first meeting on `pc` when it asks for everything (a new PC, or one restored from a backup). */
const fromStart = async (pc: Pc, asker: string, who: string): Promise<unknown[]> =>
  unitsIn({ params: await pc.sync.core.serve({ who: [who, `${LENA}:member`] }, asker) }, 'messages').map((row) => row?.body);

test('what she writes in the old local meeting after joining, before the company\'s came, goes to nobody, nor does a new name', async () => {
  const net = new Net();
  const a = employer(net);
  const first = makePc(net, 'dev_seat');
  joinToday(a, first, LENA);
  relink(net);
  await settled();
  const second = makePc(net, 'dev_lena');
  second.h.clock.advance(2 * WEEK);
  setUp(second);
  second.h.clock.advance(60_000);
  joinToday(a, second, LENA, { by: first, mine: [first] });
  second.h.clock.advance(60_000);
  say(second, 'Between');
  second.h.chats.update(COMPANY_ROOM_ID, { title: 'My room' }, 'human');
  second.h.clock.advance(60_000);
  net.part(a, second); // her first PC is the only way
  link(first, second);
  await settled();
  const title = a.h.chats.get(COMPANY_ROOM_ID)!.title;
  const check = (when: string) => {
    assert.deepEqual([said(a), said(first)], [['human: Welcome'], ['owner: Welcome']], when);
    assert.deepEqual([a, first].map((pc) => pc.h.chats.get(COMPANY_ROOM_ID)?.title), [title, title], when);
  };
  check('through her first PC');
  net.together(a, second);
  relink(net);
  await settled();
  check('straight');
  for (const [asker, who] of [['dev_a', 'human:ceo'], ['dev_seat', `${LENA}:member`]]) assert.ok(!(await fromStart(second, asker, who)).includes('Between'), asker);
  second.h.clock.advance(60_000);
  say(second, 'Hello all');
  await settled();
  assert.deepEqual([said(a), said(first)], [['human: Welcome', `${LENA}: Hello all`], ['owner: Welcome', 'human: Hello all']]);
});

test('a seat whose clock differs from the company\'s says in its meeting what is meant for it, and nothing older', async () => {
  for (const off of [-60 * 60_000, 60 * 60_000]) {
    const net = new Net();
    const a = employer(net);
    const lena = makePc(net, 'dev_lena');
    setUp(lena);
    lena.h.clock.advance(WEEK);
    say(lena, 'Local before');
    lena.h.clock.advance(60_000);
    joinToday(a, lena, LENA, { at: lena.h.clock.now() + off });
    relink(net);
    await settled();
    lena.h.clock.advance(60_000);
    say(lena, 'Hello all');
    await settled();
    assert.deepEqual(said(a), ['human: Welcome', `${LENA}: Hello all`]);
    assert.deepEqual((await fromStart(lena, 'dev_a', 'human:ceo')).filter((body) => body !== 'Welcome'), ['Hello all']);
  }
});

test('her second PC takes the company\'s lines from before there was a change list from her first one too', async () => {
  const net = new Net();
  const a = employer(net);
  const first = makePc(net, 'dev_seat');
  joinToday(a, first, LENA);
  relink(net);
  await settled();
  a.h.clock.advance(2 * WEEK);
  const old = say(a, 'Old line');
  a.h.db.run("UPDATE feed SET by = '', l = at WHERE kind = 'messages' AND id = ?", [old.id]); // as an app before the list left it
  relink(net);
  await settled();
  assert.deepEqual(said(first), ['owner: Welcome', 'owner: Old line']);
  assert.equal(first.sync.core.feed.get('messages', old.id)?.by, '');
  const second = makePc(net, 'dev_lena');
  second.h.clock.advance(4 * WEEK);
  joinToday(a, second, LENA, { by: first, mine: [first] });
  net.part(a, second);
  link(first, second);
  await settled();
  assert.ok(said(second)?.includes('owner: Old line'));
});

test('what she wrote in the company\'s meeting between leaving and joining again stays with her', async () => {
  const net = new Net();
  const a = employer(net);
  const lena = makePc(net, 'dev_lena');
  lena.h.clock.advance(WEEK);
  joinToday(a, lena, LENA);
  relink(net);
  await settled();
  lena.h.clock.advance(60_000);
  say(lena, 'Hello all');
  await settled();
  net.part(a, lena);
  lena.repo.upsert({ ...lena.repo.get('dev_a')!, status: 'revoked', revokedAt: lena.h.clock.now() });
  lena.h.clock.advance(60_000);
  say(lena, 'Between');
  lena.h.clock.advance(60_000);
  joinToday(a, lena, LENA);
  relink(net);
  await settled();
  lena.h.clock.advance(60_000);
  say(lena, 'Back again');
  await settled();
  assert.deepEqual(said(a), ['human: Welcome', `${LENA}: Hello all`, `${LENA}: Back again`]);
  assert.ok(!(await fromStart(lena, 'dev_a', 'human:ceo')).includes('Between'));
});
