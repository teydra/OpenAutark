// One id for one line (Schlank 26.11.2026, chat/message-repo.ts messageIdFor): a phone's page gives its line to PC A,
// loses A's answer and gives it to PC B while the two are apart; after the link-up both hold one row with the page's id.
// Owns: these assertions. Never: a real channel (sync-net.ts passes JSON like it).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { link, makePc, Net, settle } from './sync-net.ts';

test('the same line given to two PCs while they are apart is one row on both after the link-up', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  await settle();
  assert.ok(b.h.chats.get(chat.id), 'the chat is on B');

  net.up = false;
  const apart = a.h.clock.now();
  const id = 'msg_0000000000phone001';
  a.h.chats.send({ conversationId: chat.id, body: 'written on the phone', authorId: 'human', clientId: id });
  b.h.chats.send({ conversationId: chat.id, body: 'written on the phone', authorId: 'human', clientId: id });
  await settle();
  net.up = true;
  assert.ok(await a.sync.catchUp('dev_b', apart));
  assert.ok(await b.sync.catchUp('dev_a', apart));
  await settle();
  for (const pc of [a, b]) assert.deepEqual(pc.h.chats.messages(chat.id).map((message) => [message.id, message.body]), [[id, 'written on the phone']]);
});
