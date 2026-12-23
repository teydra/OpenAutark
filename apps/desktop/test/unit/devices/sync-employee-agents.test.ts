// Owner 21.11.2026 ("natürlich sieht man alle anderen Agenten … das ist doch völliger Blödsinn"): every agent of the
// company reaches an employee's PC – without its setup, with the person's own personal manager as theirs, once also over
// a link that already has a cursor; the seat's untouched first-run Manager retires; a chat the person starts there with
// a company agent goes to the company and the line is delivered there; an employer's agent never runs on the person's PC.
// Schlank 26.11.2026: the instructions a PC of mine on an older release still puts in its agents row never go on to an
// employee's PC with it.
// Owns: these assertions only. Never: a real mesh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { fromEmployer } from '../../../src/runtime/devices/sync/employee.ts';
import { homeElsewhere, homesOf } from '../../../src/runtime/devices/sync/home.ts';
import { readRow, TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { joinToday, link, makePc, Net, relink, settle, unitsIn } from './sync-net.ts';

const LENA = 'per_lena000001';

function company() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  a.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const now = a.h.clock.now();
  const mira = agent('ag_mira', 'Mira', { createdAt: now - 20_000, deviceId: 'dev_a' });
  const leo = agent('ag_leo', 'Leo', { createdAt: now - 20_000, managerId: LENA });
  for (const one of [mira, leo]) { new AgentRepo(a.h.db).save(one); a.h.org.add(one); }
  // the old instructions column of a database from before SYSTEM.md was the one copy
  a.h.db.run('UPDATE agents SET instructions = ? WHERE id = ?', ['Private setup of the company.', 'ag_mira']);
  return { net, a, e, now };
}

const row = (pc: ReturnType<typeof makePc>, id: string) => pc.h.db.get<{ name: string; instructions: string; device_id: string | null; person_manager_id: string | null }>(
  'SELECT name, instructions, device_id, person_manager_id FROM agents WHERE id = ?', [id]);

test('every company agent reaches the employee\'s PC without its setup; their personal manager is theirs there', async () => {
  const { a, e } = company();
  link(a, e, LENA);
  assert.ok(await a.sync.catchUp('dev_e', undefined));
  await settle();
  assert.equal(row(e, 'ag_mira')?.name, 'Mira');
  assert.equal(row(e, 'ag_mira')?.instructions, '', 'its setup stays on the company\'s PCs');
  assert.equal(row(e, 'ag_mira')?.device_id, 'dev_a', 'it runs on the company PC');
  assert.equal(row(e, 'ag_leo')?.person_manager_id, 'human', 'Lena\'s personal manager is hers there');
  assert.equal(fromEmployer(e.h.db, 'ag_mira'), true);
  assert.deepEqual(homesOf(e.h.db, { id: 'ag_mira' }), [], 'a company agent without a list is not at home on the seat\'s own PCs');
});

test('a link that already has a cursor gets every agent once', async () => {
  const { a, e } = company();
  link(a, e, LENA);
  assert.ok(await a.sync.catchUp('dev_e', a.h.clock.now())); // nothing changed since: before 21.11. no agent went
  await settle();
  assert.equal(row(e, 'ag_mira')?.name, 'Mira', 'owed once');
  e.h.db.run('DELETE FROM agents WHERE id = ?', ['ag_mira']);
  assert.ok(await a.sync.catchUp('dev_e', a.h.clock.now()));
  await settle();
  assert.equal(row(e, 'ag_mira'), undefined, 'only once');
});

test('the seat\'s untouched first-run Manager retires once the company\'s agents arrive', async () => {
  const { a, e, now } = company();
  const seed = agent('ag_seed', 'Manager', { template: 'manager', createdAt: now - 5_000 });
  new AgentRepo(e.h.db).save(seed);
  e.h.org.add(seed);
  const archived: string[] = [];
  Object.assign(e.h.org, { archive: (id: string) => { archived.push(id); e.h.db.run('UPDATE agents SET archived_at = ? WHERE id = ?', [now, id]); } });
  link(a, e, LENA);
  assert.ok(await a.sync.catchUp('dev_e', undefined));
  await settle();
  assert.deepEqual(archived, ['ag_seed'], 'the company\'s manager is hers');
});

/** Lena's PC with a company folder of its own: its first-run Manager, nobody wrote with it. The company has its Manager too. */
function withSeed() {
  const { net, a, e, now } = company();
  const boss = agent('ag_boss', 'Manager', { template: 'manager', createdAt: now - 20_000 });
  const seed = agent('ag_seed', 'Manager', { template: 'manager', createdAt: now - 5_000 });
  for (const [pc, one] of [[a, boss], [e, seed]] as const) { new AgentRepo(pc.h.db).save(one); pc.h.org.add(one); }
  const archived: string[] = [];
  Object.assign(e.h.org, { archive: (id: string) => { archived.push(id); e.h.db.run('UPDATE agents SET archived_at = ? WHERE id = ?', [now, id]); } });
  return { net, a, e, archived };
}

test('a seat that joins today has one Manager, the company\'s, although the company\'s PCs are older than its own', async () => {
  const { net, a, e, archived } = withSeed();
  joinToday(a, e, LENA);
  relink(net);
  await settle();
  assert.ok(row(e, 'ag_boss'), 'the company\'s Manager came');
  assert.deepEqual(archived, ['ag_seed']);
});

test('the company\'s Manager is never the one that goes, also when it runs on her PC', async () => {
  const { net, a, e, archived } = withSeed();
  a.h.db.run("UPDATE agents SET device_id = 'dev_e' WHERE id = 'ag_boss'");
  joinToday(a, e, LENA);
  relink(net);
  await settle();
  assert.equal(row(e, 'ag_boss')?.device_id, null, 'it runs here');
  assert.deepEqual(archived, ['ag_seed']);
});

test('a PC of the owner\'s that is set up anew and takes the company\'s Manager over: its own goes, not the company\'s', async () => {
  const { net, a, e, archived } = withSeed();
  // The Manager ran on this PC before; its two entries became one there (devices/one-entry.ts agentsFollow), and nobody wrote with it.
  a.h.db.run("UPDATE agents SET device_id = 'dev_e' WHERE id = 'ag_boss'");
  joinToday(a, e);
  relink(net);
  await settle();
  assert.equal(row(e, 'ag_boss')?.device_id, null, 'it runs here');
  assert.equal(fromEmployer(e.h.db, 'ag_boss'), false, 'nothing marks it as the company\'s');
  assert.deepEqual(archived, ['ag_seed']);
});

test('the company\'s Manager, changed on a PC that joined, stays when another PC of the company is asked for the first time; joining again looks anew', async () => {
  const { net, a, e, archived } = withSeed();
  a.h.db.run("UPDATE agents SET device_id = 'dev_e' WHERE id = 'ag_boss'");
  joinToday(a, e);
  relink(net);
  await settle();
  assert.deepEqual(archived, ['ag_seed']);
  e.h.clock.advance(60_000);
  e.h.db.run("UPDATE agents SET name = 'Chief' WHERE id = 'ag_boss'");
  const other = async (id: string) => {
    const pc = makePc(net, id);
    new AgentRepo(pc.h.db).save(agent(`ag_${id}`, 'Nora', { createdAt: 1, deviceId: id }));
    link(pc, e);
    await settle();
    assert.ok(row(e, `ag_${id}`), 'its agents came');
  };
  await other('dev_b');
  assert.deepEqual(archived, ['ag_seed']);
  const again = agent('ag_again', 'Manager', { template: 'manager', createdAt: 1 }); // set up anew, it made one again
  new AgentRepo(e.h.db).save(again);
  e.h.org.add(again);
  e.h.clock.advance(60_000);
  net.part({ id: 'dev_b' }, e);
  e.h.db.run("DELETE FROM devices WHERE id = 'dev_b'"); // it left in between, and the company's PCs went from its list
  joinToday(a, e);
  await other('dev_c');
  assert.deepEqual(archived, ['ag_seed', 'ag_again']);
});

test('the Manager a PC made for itself just before it joined goes also when its clock is ahead of the company\'s', async () => {
  const { net, a, e, archived } = withSeed();
  joinToday(a, e, undefined, { at: e.h.clock.now() - 60 * 60_000 });
  relink(net);
  await settle();
  assert.deepEqual(archived, ['ag_seed']);
});

test('a PC with a company of her own keeps its Manager: that company is not the employer\'s', async () => {
  const { net, a, e, archived } = withSeed();
  e.h.tasks.create({ title: 'Pick up the prescription', assigneeKind: 'human', createdBy: 'human' });
  e.h.clock.advance(60_000);
  joinToday(a, e, LENA);
  relink(net);
  await settle();
  assert.ok(row(e, 'ag_boss'), 'the company\'s Manager came');
  assert.deepEqual(archived, []);
});

test('a company agent never runs on her PC; a chat she starts there with one goes to the company and her line is delivered there', async () => {
  const { a, e } = company();
  link(a, e, LENA);
  assert.ok(await a.sync.catchUp('dev_e', undefined));
  await settle();
  e.h.org.add(agent('ag_mira', 'Mira', { deviceId: 'dev_a' }));
  assert.equal(homeElsewhere(e.h.services, 'ag_mira'), 'dev_a', 'never here');

  const delivered: string[] = [];
  const onMessage = a.h.services.delivery.onMessage.bind(a.h.services.delivery);
  a.h.services.delivery.onMessage = (message, ...args) => { delivered.push(message.body); return onMessage(message, ...args); };
  const chat = e.h.chats.create({ agentIds: ['ag_mira'], createdBy: 'human' });
  await settle();
  e.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Hallo Mira' });
  await settle();
  const there = a.h.chats.get(chat.id);
  assert.ok(there, 'the chat reached the company');
  assert.deepEqual(a.h.db.all<{ member_id: string }>('SELECT member_id FROM members WHERE conversation_id = ? ORDER BY member_id', [chat.id]).map((m) => m.member_id), ['ag_mira', LENA]);
  assert.deepEqual(delivered, ['Hallo Mira'], 'delivered like a line from her phone');
  a.h.services.delivery.onMessage = () => {}; // the company PC stops after the next two inserts
  for (const body of ['One', 'Two']) e.h.chats.send({ conversationId: chat.id, authorId: 'human', body });
  await settle();
  a.h.services.delivery.onMessage = onMessage;
  assert.equal(a.h.delivery.recover(), 2, 'from a member every new message counts, not just the newest');
  assert.equal(a.h.delivery.recover(), 0);
  assert.deepEqual(a.h.chats.messages(chat.id).filter(m => m.kind === 'text').map(m => m.body), ['Hallo Mira', 'One', 'Two']);
});

test('a chat with one of her own agents stays on her PC', async () => {
  const { a, e } = company();
  link(a, e, LENA);
  const own = agent('ag_own', 'Own');
  new AgentRepo(e.h.db).save(own);
  e.h.org.add(own);
  const chat = e.h.chats.create({ agentIds: ['ag_own'], createdBy: 'human' });
  await settle();
  assert.equal(a.h.chats.get(chat.id), undefined);
});

test('a row from a PC of mine on an older release still carries the instructions: it goes on to the employee\'s PC without them', async () => {
  const { net, a, e } = company();
  link(a, e, LENA);
  const old = makePc(net, 'dev_old');
  link(a, old); // one of my own devices, whose agents row still carries the instructions
  assert.ok(await a.sync.catchUp('dev_e', undefined));
  await settle();
  const mine = readRow(a.h.services, TABLE.get('agents')!, 'ag_mira', 'dev_a')!;
  net.calls.length = 0;
  await a.sync.receive([{ k: 'agents', id: 'ag_mira', l: 1_000_000, by: old.id, at: a.h.clock.now() + 1_000, s: { ...mine, team: 'Docs', instructions: 'Private setup of the company.' } }], 'dev_old');
  await settle();
  const sent = net.calls.filter((call) => call.to === 'dev_e').flatMap((call) => unitsIn(call, 'agents')).filter((row) => row?.id === 'ag_mira');
  assert.equal(sent.length, 1, 'the change itself goes on');
  assert.equal(sent[0]?.team, 'Docs');
  assert.ok(!('instructions' in sent[0]!), 'the company\'s instructions do not');
  assert.equal(row(e, 'ag_mira')?.instructions, '');
});
