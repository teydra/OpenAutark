// 3.1.185: the waiting line ("Lena works on office-pc, and that PC can't be reached right now…") goes in every case where
// the wait is over or no longer true – one rule (settleAway) on the agent and device events and at the dispatcher's start.
// Owns: these assertions only. Never: real links or processes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { flush, setup } from './fakes.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { record } from '../devices/sync-net.ts';

const WORDS = (pc: string) => `Lena works on ${pc}, and that PC can't be reached right now. Your message waits and goes to Lena as soon as the PC is back.`;

/** Lena lives on office-pc, which is out of reach; one message of the person waits for her. */
async function waiting() {
  const h = setup();
  const repo = new DevicesRepo(h.db);
  const live = new Set<string>();
  Object.assign(h.services, { devices: { online: (id: string) => live.has(id) } });
  repo.upsert(record('dev_here', { self: true, name: 'notebook' }));
  repo.upsert(record('dev_server', { name: 'office-pc', lastSeenAt: 1000 }));
  repo.upsert(record('dev_linux', { name: 'linux-pc', lastSeenAt: 1000 }));
  repo.upsert(record('dev_other', { name: 'other-pc', lastSeenAt: 1000 }));
  const lena = h.org.add(agent('ag_lena', 'Lena', { deviceId: 'dev_server' }));
  const chat = h.chats.create({ agentIds: ['ag_lena'], createdBy: 'human' });
  const lines = () => h.chats.messages(chat.id, { limit: 50 }).filter((message) => message.kind === 'status').map((message) => message.body);
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'hello?', authorId: 'human' });
  await flush();
  assert.deepEqual(lines(), [WORDS('office-pc')], 'the line is there before the case');
  return { h, repo, live, lena, lines, chat };
}

test('takeover: another PC of the person went on with the agent and it is online – the line goes at once', async () => {
  const { h, live, lena, lines } = await waiting();
  live.add('dev_linux');
  lena.deviceId = 'dev_linux'; // the lease moved (sync/home.ts goesOn), the row says so
  h.bus.emit('agent.upserted', lena);
  assert.deepEqual(lines(), []);
  await h.dispatcher.stop();
});

test('the agent is archived while its PC is out of reach – the line goes', async () => {
  const { h, lena, lines } = await waiting();
  lena.archivedAt = 5;
  h.bus.emit('agent.upserted', lena);
  assert.deepEqual(lines(), []);
  await h.dispatcher.stop();
});

test('the PC is removed (revoked: no link, not online) – the line goes', async () => {
  const { h, repo, lines } = await waiting();
  repo.patch('dev_server', { status: 'revoked' });
  h.bus.emit('device.upserted', repo.get('dev_server') as never);
  assert.deepEqual(lines(), []);
  await h.dispatcher.stop();
});

test('the agent moves to another PC that is out of reach too – the line names the new PC, once', async () => {
  const { h, lena, lines } = await waiting();
  lena.deviceId = 'dev_other';
  h.bus.emit('agent.upserted', lena);
  assert.deepEqual(lines(), [WORDS('other-pc')]);
  h.bus.emit('agent.upserted', lena);
  assert.equal(lines().length, 1, 'a change that touches nothing leaves the line as it is');
  await h.dispatcher.stop();
});

test('the PC came back while the dispatcher was not started (link before start) – the start takes the line away', async () => {
  const { h, live, lines } = await waiting();
  await h.dispatcher.stop();
  live.add('dev_server'); // no device.upserted reached a dispatcher
  assert.equal(lines().length, 1, 'still there: nobody looked');
  h.dispatcher.start();
  assert.deepEqual(lines(), []);
  await h.dispatcher.stop();
});

test('a line stays while the same PC is still out of reach and the agent is still on it', async () => {
  const { h, repo, lena, lines } = await waiting();
  repo.patch('dev_server', { lastSeenAt: 2000 });
  h.bus.emit('device.upserted', repo.get('dev_server') as never);
  h.bus.emit('agent.upserted', lena);
  assert.deepEqual(lines(), [WORDS('office-pc')]);
  await h.dispatcher.stop();
});
