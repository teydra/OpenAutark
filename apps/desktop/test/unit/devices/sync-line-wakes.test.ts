// ORENDA 02.12.2026 (task_6qgdrg87, Konrad; on the Schlank state): the company's PC writes a line to an agent that runs on an employee-linked PC
// (the server): the line arrived there and started no turn – the writer's PC (rightly) wakes nobody there, and the
// receiving PC only delivered lines from an employee's PC. Now the home PC delivers a synced line from a person like a local one:
// once per message, for the newest unanswered line of a chat only, never for an old or answered one, nothing on the sender.
// Owns: these assertions only. Never: a real mesh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { homeElsewhere } from '../../../src/runtime/devices/sync/home.ts';
import { link, makePc, Net, settle } from './sync-net.ts';

const LENA = 'per_lena000001';

/** A is the company's PC (the CEO's), E the employee-linked PC where the agent Martin runs; both know him and a chat with him. */
async function setup() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  a.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const martin = agent('ag_martin', 'Martin', { createdAt: a.h.clock.now() - 20_000, deviceId: 'dev_e' });
  new AgentRepo(a.h.db).save(martin);
  a.h.org.add(martin);
  link(a, e, LENA);
  assert.ok(await a.sync.catchUp('dev_e', undefined));
  await settle();
  if (!e.h.org.get('ag_martin')) e.h.org.add(agent('ag_martin', 'Martin'));
  assert.equal(homeElsewhere(e.h.services, 'ag_martin'), undefined, 'Martin runs on the employee-linked PC');
  const chat = a.h.chats.create({ agentIds: ['ag_martin'], people: [LENA], createdBy: 'human' });
  await settle();
  assert.ok(e.h.chats.get(chat.id), 'the chat is there too');
  return { a, e, chat };
}

const wakesOf = (pc: Awaited<ReturnType<typeof setup>>['a'], agentId: string) => pc.h.wakes.list(agentId).filter((wake) => wake.reason === 'message');

test('a person\'s line from the company PC starts Martin\'s turn on his PC – once, and not on the sender', async () => {
  const { a, e, chat } = await setup();
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Hallo Martin' });
  await settle();
  assert.equal(wakesOf(e, 'ag_martin').length, 1, 'woken where he runs');
  assert.equal(wakesOf(a, 'ag_martin').length, 0, 'the sender wakes nobody (no second turn)');
});

test('the same line arriving again wakes nothing more', async () => {
  const { a, e, chat } = await setup();
  const line = a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Nur einmal' });
  await settle();
  e.h.wakes.done(e.h.wakes.claim('ag_martin').map((wake) => wake.id));
  assert.ok(await a.sync.catchUp('dev_e', undefined));
  await settle();
  assert.ok(line.id);
  assert.equal(wakesOf(e, 'ag_martin').length, 0, 'known row: no new wake');
});

test('a backlog after the link was down wakes him once per chat, for the newest line', async () => {
  const { a, e, chat } = await setup();
  e.h.wakes.done(e.h.wakes.claim('ag_martin').map((wake) => wake.id));
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'eins' });
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'zwei' });
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'drei' });
  await settle();
  assert.equal(wakesOf(e, 'ag_martin').length, 1);
});

test('a line older than the recovery window starts nothing', async () => {
  const { a, e, chat } = await setup();
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'alt' });
  e.h.clock.advance(4 * 24 * 60 * 60_000);
  await settle();
  assert.equal(wakesOf(e, 'ag_martin').length, 0, 'older than three days');
});

test('a 0.3.28 sender\'s own wake and the delivery here start one turn, not two', async () => {
  const { a, e, chat } = await setup();
  e.h.wakes.done(e.h.wakes.claim('ag_martin').map((wake) => wake.id));
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Einmal bitte' });
  await settle();
  assert.equal(wakesOf(e, 'ag_martin').length, 1, 'the delivery here');
  e.sync.wakes.receive({ wakes: [{ agentId: 'ag_martin', reason: 'message', conversationId: chat.id }] }, 'dev_a'); // what a newer sender hands over (wakes.ts)
  assert.equal(wakesOf(e, 'ag_martin').length, 1, 'the sender\'s wake merges (same key)');
});

test('a line the company wrote about a quiet or answered state starts nothing: the agent already read it', async () => {
  const { a, e, chat } = await setup();
  e.h.wakes.done(e.h.wakes.claim('ag_martin').map((wake) => wake.id));
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'leise', silent: true });
  await settle();
  assert.equal(wakesOf(e, 'ag_martin').length, 0, 'a silent line wakes nobody');
});

test('a sync cut after commit resumes once; reconnect cannot append or wake twice', async () => {
  const { a, e, chat } = await setup();
  e.h.db.exec("CREATE TEMP TRIGGER cut BEFORE UPDATE OF scoped ON pending_deliveries BEGIN SELECT RAISE(ABORT, 'cut'); END");
  const msg = a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'From the PC', clientId: 'pc-retry' });
  await settle();
  assert.equal(wakesOf(e, 'ag_martin').length, 0);
  e.h.db.exec('DROP TRIGGER cut');
  e.h.clock.advance(4 * 86_400_000); // fresh on arrival; a crash before admission must not age it out
  assert.equal(e.h.delivery.recover(), 1);
  assert.equal(wakesOf(e, 'ag_martin').length, 1);
  e.h.wakes.done(e.h.wakes.claim('ag_martin').map(w => w.id));
  assert.ok(await a.sync.catchUp('dev_e', undefined));
  await settle();
  assert.deepEqual(e.h.chats.messages(chat.id).filter(m => m.kind === 'text').map(m => m.id), [msg.id]);
  assert.equal(e.h.delivery.recover(), 0);
  assert.equal(wakesOf(e, 'ag_martin').length, 0);
});
