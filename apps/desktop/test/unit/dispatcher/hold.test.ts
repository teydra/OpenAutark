// Dispatcher.hold / release (DESIGN calls §5.5 – a call's stop holds the agent): while a hold key stands no new turn of the
// agent starts and its wakes wait; a running turn goes on; a release of the last key runs the waiting wakes; a hold with a
// time releases itself; another agent is not held. Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { ClockTimers } from '../calls/live-fixture.ts';
import { FakeExecutor, flush, openWakes, setup } from './fakes.ts';

function held() {
  const h = setup();
  const timers = new ClockTimers(h.clock);
  const executor = new FakeExecutor();
  const dispatcher = new DispatcherImpl({ services: () => h.services, executor, timers });
  h.services.dispatcher = dispatcher;
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_ann', 'Ann'));
  const tom = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' }).id;
  const ann = h.chats.create({ agentIds: ['ag_ann'], createdBy: 'human' }).id;
  dispatcher.start();
  const send = (conversationId: string, body: string) => h.chats.send({ conversationId, body, authorId: 'human' });
  const runsOf = (agentId: string) => executor.calls.filter((call) => call.request.agentId === agentId);
  return { h, timers, executor, dispatcher, tom, ann, send, runsOf };
}

test('a hold keeps new turns back until its last key is released; the waiting wake then runs; others are not held', async () => {
  const { h, dispatcher, tom, ann, send, runsOf } = held();
  dispatcher.hold('ag_tom', 'stop:call_1');
  dispatcher.hold('ag_tom', 'stop:call_2');
  send(tom, 'Are you there?');
  send(ann, 'Hello Ann');
  await flush();
  assert.equal(runsOf('ag_tom').length, 0, 'held: no turn');
  assert.equal(runsOf('ag_ann').length, 1, 'another agent is not held');
  assert.equal(openWakes(h.db).filter((row) => row.agent_id === 'ag_tom').length, 1, 'the wake waits');
  assert.equal(dispatcher.release('ag_tom', 'stop:call_1'), true);
  await flush();
  assert.equal(runsOf('ag_tom').length, 0, 'one key still stands');
  assert.equal(dispatcher.release('ag_tom', 'stop:call_nope'), false, 'an unknown key');
  assert.equal(dispatcher.release('ag_tom', 'stop:call_2'), true);
  await flush();
  assert.equal(runsOf('ag_tom').length, 1, 'the last key gone: the waiting wake runs');
  assert.equal(runsOf('ag_tom')[0].request.conversationId, tom, "the held chat's own turn");
  assert.equal(dispatcher.release('ag_tom', 'stop:call_2'), false, 'released once');
});

test('a running turn goes on under a hold; the next one waits for it', async () => {
  const { dispatcher, tom, send, runsOf } = held();
  send(tom, 'Build it.');
  await flush();
  const first = runsOf('ag_tom')[0];
  dispatcher.hold('ag_tom', 'stop:call_1');
  assert.equal(first.request.signal.aborted, false, 'a hold does not stop');
  send(tom, 'And then test it.');
  first.finish();
  await flush();
  assert.equal(runsOf('ag_tom').length, 1, 'no new turn under the hold');
  dispatcher.release('ag_tom', 'stop:call_1');
  await flush();
  assert.equal(runsOf('ag_tom').length, 2);
});

test('a hold with a time releases itself when it is up (the stop\'s 10 minutes)', async () => {
  const { timers, dispatcher, tom, send, runsOf } = held();
  dispatcher.hold('ag_tom', 'stop:call_1', 600_000);
  send(tom, 'Still there?');
  await flush();
  timers.advance(599_999);
  await flush();
  assert.equal(runsOf('ag_tom').length, 0);
  timers.advance(1);
  await flush();
  assert.equal(runsOf('ag_tom').length, 1, 'released by its timer');
  dispatcher.hold('ag_tom', 'stop:call_2', 1_000);
  dispatcher.release('ag_tom', 'stop:call_2');
  assert.equal(timers.count(), 0, 'a release clears its timer');
});
