import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';
import { fakeVoice } from './voice-fake.ts';

test('a person starts an empty group room through calls.start', async (t) => {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  f.org.add(agent('ag_ben', 'Ben'));
  createCalls(f.services as RuntimeServices, { voice: fakeVoice(() => '').opener });
  t.after(() => stopCalls(f.services));
  const room = f.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  const owner = new TestClient(f.server, OWNER);
  assert.equal(f.chats.messages(room.id, { limit: 20 }).some((m) => callRecord(m)), false);
  const { callId } = await owner.call<{ callId: string }>('calls.start', { conversationId: room.id });
  const record = f.chats.messages(room.id, { limit: 20 }).map((m) => callRecord(m)).find((call) => call?.id === callId);
  assert.equal(record?.participant, 'device:pc');
  assert.equal(record?.endedAt, undefined);
  assert.equal((await owner.call<{ callId: string }>('calls.start', { conversationId: room.id })).callId, callId);
});
