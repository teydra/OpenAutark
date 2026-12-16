// A colleague's line handed over from another PC is folded into the running
// turn like a local one – 'important' stays for people's lines (chat/delivery-route.ts deliverHandedOver).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { deliverHandedOver } from '../../../src/runtime/chat/delivery-route.ts';
import { agent, harness } from './harness.ts';

test('deliverHandedOver: a colleague\'s un-quiet line handed over from another PC is folded (steer); only a person\'s important line is urgent', () => {
  const h = harness();
  h.org.add(agent('ag_jonas', 'Jonas'));
  h.org.add(agent('ag_nora', 'Nora'));
  const pair = h.chats.create({ agentIds: ['ag_jonas', 'ag_nora'], humans: false, createdBy: 'ag_nora' });
  const calls: string[] = [];
  const s = {
    chats: h.chats, log: h.services.log,
    dispatcher: { urgent: async (agentId: string) => { calls.push(`urgent:${agentId}`); }, steer: async (agentId: string) => { calls.push(`steer:${agentId}`); return true; } },
  } as unknown as Pick<RuntimeServices, 'chats' | 'dispatcher' | 'log'>;
  const seen = () => h.chats.markRead(pair.id, 'ag_jonas', h.chats.messages(pair.id, { limit: 100 }).at(-1)!.seq);
  h.chats.send({ conversationId: pair.id, body: 'noted', authorId: 'ag_nora', silent: true });
  deliverHandedOver(s, 'ag_jonas', pair.id);
  assert.deepEqual(calls, [], 'a quiet line: the wake alone');
  h.chats.send({ conversationId: pair.id, body: 'Stop, YouTube refuses automated access.', authorId: 'ag_nora' });
  deliverHandedOver(s, 'ag_jonas', pair.id);
  assert.deepEqual(calls, ['steer:ag_jonas'], 'before B-080 only a person\'s line was folded');
  seen();
  h.chats.send({ conversationId: pair.id, body: 'Now!', authorId: 'ag_nora', priority: 'important' });
  deliverHandedOver(s, 'ag_jonas', pair.id);
  assert.deepEqual(calls, ['steer:ag_jonas', 'steer:ag_jonas'], 'a colleague\'s important line is folded, not urgent');
  seen();
  h.chats.send({ conversationId: pair.id, body: 'my own line', authorId: 'ag_jonas' });
  deliverHandedOver(s, 'ag_jonas', pair.id);
  assert.equal(calls.length, 2, 'the agent\'s own line: nothing');
});
