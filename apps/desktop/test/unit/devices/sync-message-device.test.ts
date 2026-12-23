// 2.1.173: the device a line was written on travels with it (chat/speech-meta.ts withDevice, meta.device = its public key):
// the server's agent reads the notebook's number at a line written on the notebook, an employee's PC never gets the device of
// anyone else's line, and that PC sending rows back takes nothing away here.
// Owns: these assertions only. Never: a real mesh.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { sentOn } from '../../../src/runtime/context/user-device.ts';
import { link, makePc, Net, settle, unitsIn } from './sync-net.ts';

const LENA = 'per_lena000001';

test('a line written on the notebook reaches the server with the notebook\'s device, and a moved number is read as the new one', async () => {
  const net = new Net();
  const server = makePc(net, 'dev_a');
  const notebook = makePc(net, 'dev_b');
  link(server, notebook);
  for (const pc of [server, notebook]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const chat = server.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  await settle();
  const onNotebook = notebook.h.chats.send({ conversationId: chat.id, authorId: 'human', authorKind: 'human', body: 'Wrong here', readOn: 'dev_b' });
  const onServer = server.h.chats.send({ conversationId: chat.id, authorId: 'human', authorKind: 'human', body: 'And here', readOn: 'dev_a' });
  await settle();
  for (const pc of [server, notebook]) {
    const ctx = { services: pc.h.services };
    assert.equal(sentOn(ctx, pc.h.chats.message(onNotebook.id)!), ` 1.${notebook.device.n}`, `the notebook's line on ${pc.id}`);
    assert.equal(sentOn(ctx, pc.h.chats.message(onServer.id)!), ` 1.${server.device.n}`, `the server's line on ${pc.id}`);
  }
  server.numbers.deviceList.delete(notebook.device.n);
  server.numbers.know({ list: 'devices', entry: { ...notebook.device, n: 7 } });
  assert.equal(sentOn({ services: server.h.services }, server.h.chats.message(onNotebook.id)!), ' 1.7');
});

test('an employee\'s PC gets no device of the owner\'s line, keeps its own, and nothing it sends erases one here', async () => {
  const net = new Net();
  const server = makePc(net, 'dev_a');
  const theirs = makePc(net, 'dev_e');
  link(server, theirs, LENA);
  server.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  server.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const chat = server.h.chats.create({ title: 'Launch', agentIds: ['ag_mara'], people: [LENA], createdBy: 'human' });
  const mine = server.h.chats.send({ conversationId: chat.id, authorId: 'human', authorKind: 'human', body: 'From the owner', readOn: 'dev_a' });
  await settle();
  const there = theirs.h.chats.message(mine.id);
  assert.ok(there, 'the line itself is there');
  assert.equal(there!.meta.device, undefined);
  const rows = net.calls.filter((call) => call.to === 'dev_e').flatMap((call) => unitsIn(call, 'messages'));
  assert.ok(rows.length > 0);
  assert.ok(!JSON.stringify(rows).includes('key_dev_a'), 'never on the wire');

  const hers = theirs.h.chats.send({ conversationId: chat.id, authorId: 'human', authorKind: 'human', body: 'From Lena', readOn: 'dev_e' });
  await settle();
  assert.equal(server.h.chats.message(hers.id)?.meta.device, 'key_dev_e', 'the agent here reads her device');
  assert.equal(theirs.h.chats.message(hers.id)?.meta.device, 'key_dev_e', 'and her own PC keeps it');
  assert.equal(server.h.chats.message(mine.id)?.meta.device, 'key_dev_a', 'the owner\'s line lost nothing');
});
