// Unit (INT-8): the dispatcher names the kind of every abort in the signal's reason
// (details.stopKind), and the fake engine reads it: after the person's Stop the stopped input
// stays history, while a turn cut off by urgent work or a shutdown runs its input again.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const kindOf = (signal: AbortSignal) => (signal.reason as WorkforceError | undefined)?.details?.stopKind;

test('every abort reason names its kind: Stop is the human, an important message urgent, stop() a shutdown', async () => {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  const a = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const b = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();
  h.chats.send({ conversationId: a.id, body: 'long job', authorId: 'human' });
  await flush();
  const stopped = h.executor.last();
  await h.dispatcher.interrupt('ag_tom', a.id);
  assert.equal(kindOf(stopped.request.signal), 'human');

  h.chats.send({ conversationId: b.id, body: 'research', authorId: 'human' });
  await flush();
  const overtaken = h.executor.last();
  h.chats.send({ conversationId: a.id, body: 'Call me now', authorId: 'human', priority: 'important' });
  await flush();
  assert.equal(kindOf(overtaken.request.signal), 'urgent');
  assert.equal((overtaken.request.signal.reason as WorkforceError).code, 'cancelled');

  const urgent = h.executor.last();
  await h.dispatcher.stop();
  assert.equal(kindOf(urgent.request.signal), 'shutdown');
});
