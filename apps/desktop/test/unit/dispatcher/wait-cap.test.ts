// 22.1.66 wiring (dispatcher.ts waitsForColleagues): a colleague's 1:1 line from a turn that still runs holds the receiver's
// turn back; the dispatcher's own timer (deps.timers) pumps the receiver once the line is WAIT_CAP_MS old – the sender's
// turn is still running then. The rule itself: test/unit/agents/dispatch-wait-cap.test.ts.
// Owns: this assertion only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { ClockTimers } from '../calls/live-fixture.ts';
import { FakeExecutor, flush, setup } from './fakes.ts';

const CAP = 60_000;

test("a colleague's line from a still running turn holds the receiver until the cap timer pumps it", async () => {
  const h = setup();
  const timers = new ClockTimers(h.clock);
  const executor = new FakeExecutor();
  const dispatcher = new DispatcherImpl({ services: () => h.services, executor, timers });
  h.services.dispatcher = dispatcher;
  h.org.add(agent('ag_a', 'Ann'));
  h.org.add(agent('ag_b', 'Ben'));
  const own = h.chats.create({ agentIds: ['ag_a'], createdBy: 'human' }).id;
  const pair = findOrCreateDirect(h.services, 'ag_a', 'ag_b', { createdBy: 'ag_a' });
  dispatcher.start();
  h.chats.send({ conversationId: own, body: 'Work on it for a long time.', authorId: 'human' });
  await flush();
  const [ann] = executor.calls.filter((call) => call.request.agentId === 'ag_a');
  assert.ok(ann, 'Ann runs');
  h.chats.send({ conversationId: pair, body: 'Ben, a question.', authorId: 'ag_a', authorKind: 'agent', runId: ann.request.runId });
  await flush();
  const bens = () => executor.calls.filter((call) => call.request.agentId === 'ag_b');
  assert.equal(bens().length, 0, "Ben waits for Ann's running turn");
  timers.advance(CAP - 1_000);
  await flush();
  assert.equal(bens().length, 0, 'still before the cap');
  timers.advance(1_100);
  await flush();
  assert.equal(ann.done, false, "Ann's turn still runs");
  assert.equal(bens().length, 1, "the cap timer pumped Ben: his turn starts");
  assert.equal(bens()[0].request.conversationId, pair);
  await dispatcher.stop();
});
