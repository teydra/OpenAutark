// B-078 employees (devices/sync/rows.ts, employee.ts): a person's status change of their task on their own PC runs the
// task service's path on the company PC (the owner hears "done" like from her phone); her own open to-dos travel to
// the company as tasks assigned to her – except private ones – and
// once there, their later changes follow; rows from the employer go on to her other PCs with their origin, so those
// send her lines straight back to the company. A stale status in her row (an offline edit) or a row that loses moves
// no status; a to-do an agent of her PC made reaches the company too, with her as its maker there, and one a plugin made keeps
// the plugin as its maker.
// Owns: these assertions only. Never: a real mesh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { pluginAuthor } from '../../../src/shared/model/external-contacts.ts';
import { agent } from '../chat/harness.ts';
import { joinToday, link, makePc, Net, record, relink, settle, type Pc } from './sync-net.ts';

const LENA = 'per_lena000001';

function company() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  link(a, e, LENA);
  a.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  return { net, a, e };
}

test('her "done" on her own PC runs the completion on the company PC: status, result and the owner\'s notice', async () => {
  const { a, e } = company();
  const task = a.h.tasks.create({ title: 'Call the client', assigneeKind: 'human', assigneeId: LENA, createdBy: 'human' });
  await settle();
  assert.equal(e.h.tasks.get(task.id)?.status, 'open');
  e.h.tasks.finish(task.id, { status: 'done' as const, ...{ summary: 'Called them', evidence: [], verification: 'reported_by_human' } }, 'human');
  await settle();
  const there = a.h.tasks.get(task.id)!;
  assert.equal(there.status, 'done');
  assert.equal(there.result?.summary, 'Called them');
  assert.equal(there.result?.verification, 'reported_by_human');
  assert.ok(a.h.notified.some((note) => note.kind === 'done' && note.taskId === task.id), 'the owner hears it, as from her phone');
  assert.equal(e.h.tasks.get(task.id)?.status, 'done', 'and it stays done on her PC');
});

test('her own open to-dos reach the company as hers; not her private ones; a done one follows once it went', async () => {
  const { net, a, e } = company();
  const mine = e.h.tasks.create({ title: 'Prepare the slides', assigneeKind: 'human', createdBy: 'human' });
  await settle();
  const there = a.h.tasks.get(mine.id);
  assert.ok(there, 'it went to the company');
  assert.deepEqual([there!.assigneeKind, there!.assigneeId, there!.createdBy], ['human', LENA, LENA]);

  e.h.tasks.finish(mine.id, { status: 'done' as const, ...{ summary: 'Sent', evidence: [], verification: 'reported_by_human' } }, 'human');
  await settle();
  assert.equal(a.h.tasks.get(mine.id)?.status, 'done', 'its change followed');

  net.up = false;
  const before = e.h.tasks.create({ title: 'Book the train', assigneeKind: 'human', createdBy: 'human' });
  const own = e.h.tasks.create({ title: 'Dentist', assigneeKind: 'human', createdBy: 'human', private: true });
  await settle();
  net.up = true;
  assert.ok(await e.sync.catchUp('dev_a', undefined));
  await settle();
  assert.ok(a.h.tasks.get(before.id), 'one made while the company was away goes at the link-up');
  assert.equal(a.h.tasks.get(own.id), undefined);
});

test('a PC that held her own life before it joined keeps her own to-dos: only a seat PC sends them', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  const pharmacy = e.h.tasks.create({ title: 'Pick up the prescription', assigneeKind: 'human', createdBy: 'human' });
  e.h.clock.advance(60_000);
  link(a, e, LENA);
  a.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const later = e.h.tasks.create({ title: 'Call the bank', assigneeKind: 'human', createdBy: 'human' });
  await settle();
  assert.ok(await e.sync.catchUp('dev_a', undefined));
  await settle();
  assert.equal(a.h.tasks.get(pharmacy.id), undefined, 'not at the first link-up');
  assert.equal(a.h.tasks.get(later.id), undefined, 'nor one made later');
  const fromThere = a.h.tasks.create({ title: 'Call the client', assigneeKind: 'human', assigneeId: LENA, createdBy: 'human' });
  await settle();
  assert.equal(e.h.tasks.get(fromThere.id)?.status, 'open', 'the tasks of the company still reach her');
});

const WEEK = 7 * 24 * 60 * 60_000;
const settled = async (): Promise<void> => { for (let i = 0; i < 4; i++) await settle(); };
const todo = (pc: Pc, title: string, more: { private?: boolean } = {}) => pc.h.tasks.create({ title, assigneeKind: 'human', createdBy: 'human', ...more });
const titles = (pc: Pc): string[] => pc.h.db.all<{ title: string }>('SELECT title FROM tasks ORDER BY title').map((row) => row.title);
/** The company Lena joins today: its agent is older than anything of hers. */
function employer(net: Net): Pc {
  const a = makePc(net, 'dev_a');
  a.h.db.run("INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)", [LENA]);
  a.h.db.run("INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_boss', 'Boss', '{}', 'human', 500, 500)");
  a.h.clock.advance(WEEK);
  return a;
}

test('a PC with a company of her own that joins today keeps her to-dos, although the employer\'s PCs are older than all of hers', async () => {
  const net = new Net();
  const a = employer(net);
  const lena = makePc(net, 'dev_lena');
  todo(lena, 'Pick up the prescription');
  lena.h.clock.advance(WEEK);
  joinToday(a, lena, LENA);
  relink(net);
  await settled();
  todo(lena, 'Call the bank');
  todo(lena, 'Dentist', { private: true });
  await settled();
  assert.deepEqual(titles(a), []);
  assert.doesNotMatch(JSON.stringify(net.calls.filter((call) => call.to === 'dev_a')), /prescription|the bank|Dentist/, 'nor do their words go there in any other shape');
});

test('a PC that joins today as her seat only sends her open to-dos, although the company\'s agents are older than the join', async () => {
  const net = new Net();
  const a = employer(net);
  const lena = makePc(net, 'dev_lena');
  lena.h.clock.advance(60_000);
  joinToday(a, lena, LENA);
  relink(net);
  await settled();
  lena.h.clock.advance(60_000);
  todo(lena, 'Prepare the slides');
  await settled();
  assert.deepEqual(titles(a), ['Prepare the slides']);
});

/** Her first PC learns of her second from the company's list: accepted now, by `by`. */
function learns(first: Pc, second: Pc, by: Pc): void {
  first.repo.upsert(record(second.id));
  first.h.db.run('UPDATE devices SET n = ?, user_n = ?, added_by = ?, added_at = ? WHERE id = ?', [second.device.n, second.device.user, by.device.n, second.h.clock.now(), second.id]);
  for (const pc of [first, second]) for (const other of [first, second]) pc.numbers.know({ list: 'devices', entry: other.device });
}

test('her own company on two PCs: neither sends its to-dos, also not the one that knows the employer only through her first', async () => {
  const net = new Net();
  const a = employer(net);
  const lena = makePc(net, 'dev_lena');
  const second = makePc(net, 'dev_second');
  link(lena, second);
  todo(lena, 'Pick up the prescription');
  todo(second, 'Renew the passport');
  await settled();
  for (const pc of [lena, second]) pc.h.clock.advance(WEEK);
  joinToday(a, lena, LENA);
  joinToday(a, second, LENA, { by: lena, mine: [lena] });
  relink(net);
  await settled();
  todo(lena, 'Call the bank');
  todo(second, 'Book the flight');
  await settled();
  assert.deepEqual(titles(a), []);
});

test('a PC with a company of her own that joins after her seat keeps its to-dos, and her seat does not pass them on', async () => {
  const net = new Net();
  const a = employer(net);
  const first = makePc(net, 'dev_first');
  joinToday(a, first, LENA);
  relink(net);
  await settled();
  first.h.clock.advance(60_000);
  todo(first, 'Prepare the slides');
  await settled();
  assert.deepEqual(titles(a), ['Prepare the slides']);
  const second = makePc(net, 'dev_second');
  createNumbers({ db: second.h.db, clock: second.h.clock, stampIds: true }); // its own ids are stamps before it joins too
  second.h.clock.advance(WEEK);
  todo(second, 'Pick up the prescription');
  second.h.clock.advance(WEEK);
  joinToday(a, second, LENA, { mine: [first] });
  learns(first, second, a);
  relink(net);
  await settled();
  todo(second, 'Call the bank');
  await settled();
  assert.ok(titles(first).includes('Call the bank'), 'her two PCs share it');
  assert.deepEqual(titles(a), ['Prepare the slides']);
});

for (const [name, founder, bySeat] of [['', false, false], [' (it does not say who accepted the PC that founded it)', true, false],
  [', accepted by her seat, which knows the PC at home from its lists', true, true]] as const) test(`a company she founded later at home keeps its to-dos when only a PC that made none of them joins${name}`, async () => {
  const net = new Net();
  const a = employer(net);
  const seat = makePc(net, 'dev_first');
  joinToday(a, seat, LENA);
  relink(net);
  await settled();
  seat.h.clock.advance(60_000);
  todo(seat, 'Prepare the slides');
  await settled();
  const home = makePc(net, 'dev_home');
  const laptop = makePc(net, 'dev_laptop');
  for (const pc of [home, laptop]) pc.h.clock.advance(WEEK);
  link(home, laptop);
  const lists = createNumbers({ db: home.h.db, clock: home.h.clock, stampIds: true }); // her company at home has its own lists
  createNumbers({ db: laptop.h.db, clock: laptop.h.clock, stampIds: true }).join({ users: lists.users(), devices: [
    ...lists.devices().filter((entry) => entry.ref === home.id), { ...laptop.device, n: 2, user: 1, ref: laptop.id, addedAt: laptop.h.clock.now(), addedBy: 1 }] }, { user: 1, device: 2 });
  await settled();
  todo(home, 'Pick up the prescription');
  await settled();
  assert.deepEqual(titles(laptop), ['Pick up the prescription'], 'her company at home is on both');
  laptop.h.clock.advance(WEEK);
  joinToday(a, laptop, LENA, { ...(bySeat ? { by: seat } : {}), mine: [seat] });
  if (founder) laptop.h.db.run('UPDATE devices SET added_by = NULL WHERE id = ?', [home.id]);
  learns(seat, laptop, bySeat ? seat : a);
  if (bySeat) {
    const door = (pc: Pc) => createNumbers({ db: pc.h.db, clock: pc.h.clock, stampIds: true });
    door(seat).take({ users: door(laptop).users(), devices: door(laptop).devices() });
    assert.deepEqual({ ...seat.h.db.get<Record<string, unknown>>('SELECT added_by AS by, user_n AS user FROM devices WHERE id = ?', [home.id]) }, { by: null, user: seat.device.user }, 'her seat has the PC at home as hers');
  }
  relink(net);
  await settled();
  todo(laptop, 'Call the bank');
  await settled();
  assert.deepEqual(titles(a), ['Prepare the slides']);
  assert.doesNotMatch(JSON.stringify(net.calls.filter((call) => call.to === 'dev_a')), /prescription|the bank/, 'nor do their words go there in any other shape');
});

test('her two PCs from before there were lists (nobody knows who accepted them) both send her open to-dos', async () => {
  const net = new Net();
  const a = employer(net);
  const [first, second] = [makePc(net, 'dev_first'), makePc(net, 'dev_second')];
  joinToday(a, first, LENA);
  joinToday(a, second, LENA, { mine: [first] });
  learns(first, second, a);
  for (const pc of [first, second]) {
    pc.h.db.run('UPDATE devices SET added_by = NULL');
    pc.h.db.run('UPDATE devices SET paired_at = ? WHERE id = ?', [pc.h.clock.now(), a.id]);
    pc.h.clock.advance(60_000);
  }
  relink(net);
  await settled();
  todo(first, 'Prepare the slides');
  todo(second, 'Book the room');
  await settled();
  todo(first, 'Order the badges');
  await settled();
  assert.deepEqual(titles(a), ['Book the room', 'Order the badges', 'Prepare the slides']);
});

for (const [name, own] of [['her first PC', true], ['the company', false]] as const) {
  test(`a fresh second PC beside her seat, accepted by ${name}, sends her open to-dos like the first`, async () => {
    const net = new Net();
    const a = employer(net);
    const first = makePc(net, 'dev_first');
    joinToday(a, first, LENA);
    relink(net);
    await settled();
    first.h.clock.advance(60_000);
    const slides = todo(first, 'Prepare the slides');
    await settled();
    const second = makePc(net, 'dev_second');
    second.h.clock.advance(WEEK);
    const by = own ? first : a;
    joinToday(a, second, LENA, { by, mine: [first] });
    learns(first, second, by);
    relink(net);
    await settled();
    second.h.clock.advance(60_000);
    second.h.tasks.update(slides.id, { title: 'Prepare all slides' }, 'human'); // changed there, still made on the first
    await settled();
    todo(second, 'Order the badge');
    await settled();
    assert.deepEqual(titles(a), ['Order the badge', 'Prepare all slides']);
  });
}


test('a to-do an agent on her PC made for her reaches the company as hers, with her as its maker there', async () => {
  const { a, e } = company();
  e.h.org.add(agent('ag_helper', 'Helper'));
  const todo = e.h.tasks.create({ title: 'Sign the contract', assigneeKind: 'human', createdBy: 'ag_helper' });
  await settle();
  const there = a.h.tasks.get(todo.id);
  assert.ok(there, 'it went to the company although an agent made it');
  assert.deepEqual([there!.assigneeKind, there!.assigneeId, there!.createdBy], ['human', LENA, LENA], 'the unknown agent stands as Lena here');
});

test('a to-do a plugin on her PC made for her reaches the company with the plugin as its maker: its words are not hers', async () => {
  const { a, e } = company();
  const by = pluginAuthor('invoices', 'Invoices');
  const todo = e.h.tasks.create({ title: 'Pay invoice 12', assigneeKind: 'human', createdBy: by });
  await settle();
  const there = a.h.tasks.get(todo.id);
  assert.ok(there, 'it went to the company');
  assert.deepEqual([there!.assigneeKind, there!.assigneeId, there!.createdBy], ['human', LENA, `ext:plugin:invoices@${LENA}:Invoices`], 'and it says that it is a plugin of hers');
});

test('the employer\'s rows go on to her other PC with their origin, and that PC sends her line straight back', async () => {
  const { net, a, e } = company();
  const e2 = makePc(net, 'dev_e2', { user: e.device.user });
  link(e, e2); // her second PC, linked as her own device
  const chat = a.h.chats.create({ agentIds: [], people: [LENA], createdBy: 'human', title: 'With Lena' });
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Hi Lena' });
  await settle();
  assert.equal(e2.h.chats.get(chat.id)?.title, 'With Lena', 'her other PC has the chat through her first PC');
  assert.ok(net.calls.filter((call) => call.method === 'rows' && call.from === 'dev_e' && call.to === 'dev_e2').some((call) => (call.params as { rows: Array<{ o?: string }> }).rows.some((row) => row.o === 'dev_a')), 'with the company it came from');

  // The company stores her second PC; her line from there goes straight to it.
  link(a, e2, LENA);

  const line = e2.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'From my laptop' });
  await settle();
  assert.equal(a.h.chats.message(line.id)?.authorId, LENA);
  assert.ok(net.calls.some((call) => call.from === 'dev_e2' && call.to === 'dev_a'), 'sent from her second PC directly');
});
