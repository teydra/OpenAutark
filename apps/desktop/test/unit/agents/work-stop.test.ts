// Tests for the person's emergency stop of all agent work (21.10. 17:09, agents/work-stop.ts with
// the real dispatcher and run journal): Stop aborts every running turn at once as the person's Stop,
// holds new turns and survives a restart (kv); Resume lets what waited run. The RPC tiers and the 'work.state' event follow the computer-use brake.
// Live test C4: the stop asks every engine to end its background commands (Engine.stopBackground).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { FakeExecutor, flush, openWakes, setup } from '../dispatcher/fakes.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { WorkStop, afterFirstStart, bindWorkStop, endWork, workStopOf } from '../../../src/runtime/agents/work-stop.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { mayReceive } from '../../../src/runtime/rpc/scopes.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { SecretService } from '../../../src/runtime/contracts.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

function stage() {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  h.services.runs = runs;
  h.services.secrets = { redact: (text: string) => text } as unknown as SecretService;
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const stop = new WorkStop({ services: () => h.services });
  bindWorkStop(h.services, stop);
  return { h, runs, chat, stop };
}

test('Stop: every running turn ends at once (mid-call too), nothing starts until Resume, then what waited runs', async () => {
  const { h, runs, chat, stop } = stage();
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'pay the supplier', authorId: 'human' });
  await flush();
  const call = h.executor.last();
  runs.start({ id: call.request.runId, agentId: 'ag_tom', conversationId: chat.id, trigger: 'message' });
  // Our external call in flight: the registry marks it unknown when the abort cuts it (tools/registry.ts).
  const pay = runs.item(call.request.runId, { kind: 'tool_call', name: 'payments.pay', data: { callId: 'c1', summary: 'Pay 120 EUR to ACME', category: 'write_system' }, effectStatus: 'pending' });
  call.request.signal.addEventListener('abort', () => runs.updateItem(pay.id, { effectStatus: 'unknown' }), { once: true });
  // An engine-native command without its result.
  runs.item(call.request.runId, { kind: 'tool_call', name: 'shell', data: { callId: 'n1', own: true, args: 'git push' }, effectStatus: 'none' });
  call.request.onTool?.('c1', true);

  const state = stop.stop();
  assert.equal(state.stopped, true);
  assert.equal(state.stoppedRuns, 1);
  assert.equal(call.request.signal.aborted, true, 'the emergency stop does not wait for the tool boundary');
  assert.equal(call.request.control.stopKind, 'human', 'a task the turn worked on pauses (turn-finish: stopped)');
  assert.equal(h.tasks.list({}).some((task) => task.title.startsWith('Did this happen?')), false, 'no "Did this happen?" to-dos');

  h.chats.send({ conversationId: chat.id, body: 'what happened?', authorId: 'human' });
  await flush();
  assert.equal(h.executor.calls.length, 1, 'held while stopped');
  assert.equal(stop.stop().at, state.at, 'a second Stop changes nothing');
  const resumed = stop.resume();
  assert.equal(resumed.stopped, false);
  await flush();
  assert.equal(h.executor.calls.length, 2, 'the message written meanwhile is answered after Resume');
  h.executor.last().finish();
  await flush();
  assert.equal(openWakes(h.db).length, 0);
  assert.deepEqual(h.of('work.state').map((item) => item.stopped), [true, false], 'stop, resume');
});

test('a stored stop survives a restart: the new runtime starts held until the person resumes', async () => {
  const { h, chat, stop } = stage();
  stop.stop('Pixel 9');
  await h.dispatcher.stop();
  // "Restart": a new dispatcher and latch on the same database.
  const executor = new FakeExecutor();
  const dispatcher = new DispatcherImpl({ services: () => h.services, executor });
  h.services.dispatcher = dispatcher;
  const again = new WorkStop({ services: () => h.services });
  assert.deepEqual({ stopped: again.current().stopped, from: again.current().stoppedFrom }, { stopped: true, from: 'Pixel 9' });
  again.restore();
  dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'still there?', authorId: 'human' });
  await flush();
  assert.equal(executor.calls.length, 0, 'held from the start');
  again.resume();
  await flush();
  assert.equal(executor.calls.length, 1, 'Resume lets it run');
  assert.equal(new WorkStop({ services: () => h.services }).current().stopped, false, 'the latch is gone from the store');
  executor.last().finish();
  await flush();
  await dispatcher.stop();
});

test('a company opened from a backup: no turn, timed task or watch before the person presses Start; any other company starts them at once', async () => {
  const { h, chat, stop } = stage();
  let begun = 0;
  afterFirstStart(h.services, () => { begun++; });
  assert.equal(begun, 1, 'a company as usual');
  stop.stop();
  afterFirstStart(h.services, () => { begun++; });
  assert.equal(begun, 2, 'the person’s own Stop holds turns, not the clock');
  stop.resume();
  await h.dispatcher.stop();

  // What portability/new-company.ts leaves in the copy's database.
  h.db.run("INSERT OR REPLACE INTO kv (ns, key, value, updated_at) VALUES ('work', 'stop', ?, 1)", [JSON.stringify({ stopped: true, at: 1, stoppedRuns: 0, why: 'restored' })]);
  const executor = new FakeExecutor();
  const dispatcher = new DispatcherImpl({ services: () => h.services, executor });
  h.services.dispatcher = dispatcher;
  const copy = new WorkStop({ services: () => h.services });
  bindWorkStop(h.services, copy);
  copy.restore();
  assert.equal(copy.current().why, 'restored');
  dispatcher.start();
  begun = 0;
  afterFirstStart(h.services, () => { begun++; });
  const off = afterFirstStart(h.services, () => assert.fail('the runtime stopped meanwhile'));
  off();
  h.chats.send({ conversationId: chat.id, body: 'pay the supplier', authorId: 'human' });
  await flush();
  assert.deepEqual([begun, executor.calls.length], [0, 0], 'nothing acts twice beside the original');
  copy.resume();
  await flush();
  assert.deepEqual([begun, executor.calls.length], [1, 1], 'Start lets it all run');
  copy.stop();
  copy.resume();
  assert.equal(begun, 1, 'begun once');
  assert.equal(copy.current().why, undefined, 'from then on a company as usual');
  executor.last()?.finish();
  await flush();
  await dispatcher.stop();
});

test('RPC: work.state, work.stop and work.resume for every paired device; no stop without a halting dispatcher', () => {
  const table = createHandlerTable();
  for (const method of ['work.state', 'work.stop', 'work.resume']) assert.deepEqual(table.get(method)!.rule, {}, method);
  const { h } = stage();
  assert.equal(workStopOf(h.services).stopped, false);
  assert.throws(() => workStopOf({}), (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable');
  const plain = setup();
  Object.assign(plain.services, { dispatcher: { activity: () => [] } });
  assert.throws(() => new WorkStop({ services: () => plain.services }).stop(), (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable');
});

test('live test C4: the stop asks every engine to end its background commands at once; a failing engine does not stop the brake', async () => {
  const { h, stop } = stage();
  const asked: string[] = [];
  const engines = [
    { id: 'sync', stopBackground: () => { asked.push('sync'); throw new Error('thrown at once'); } }, // before codex: the others are still asked
    { id: 'codex', stopBackground: async () => { asked.push('codex'); return 2; } },
    { id: 'claude' }, // no background commands of its own to end
    { id: 'fake', stopBackground: async () => { asked.push('fake'); throw new Error('server gone'); } },
  ];
  (h.services as unknown as { engines: unknown }).engines = { all: () => engines, get: () => undefined };
  const state = stop.stop();
  assert.equal(state.stopped, true);
  assert.deepEqual(asked, ['sync', 'codex', 'fake'], 'asked within the stop itself');
  assert.equal(stop.current().stopped, true);
  stop.resume();
  // A registry that cannot build its engines: the brake still holds (the failure is logged).
  (h.services as unknown as { engines: unknown }).engines = { all: () => { throw new Error('factory failed'); }, get: () => undefined };
  assert.equal(stop.stop().stopped, true);
  stop.resume();
});

test("scopes: 'work.state' reaches every paired device (the brake's state on the phone), over plain LAN http too", () => {
  const device = (secure: boolean): ClientScope => ({ kind: 'device', deviceId: 'dev_pixel', secure });
  const state = { stopped: true, at: 1, stoppedRuns: 1 };
  for (const scope of [device(false), device(true)]) assert.equal(mayReceive(scope, 'system', 'work.state'), true);
  assert.equal(mayReceive({ kind: 'person', personId: 'p', deviceId: 'd', tokenId: 't' }, 'system', 'work.state'), false, 'a person hears through people/events.ts');
  assert.equal(mayReceive({ kind: 'owner' }, 'system', 'work.state'), true);
});

test('5.1.19: this device was removed from the company: its turns, engines\' commands and linked PCs\' calls end once, without the latch; another company works on', async () => {
  const { h, chat, stop } = stage();
  const other = stage();
  const asked: string[] = [];
  h.services.engines = { all: () => [{ id: 'claude', stopBackground: async () => { asked.push('claude'); } }] } as unknown as typeof h.services.engines;
  for (const one of [{ h, chat }, other]) {
    one.h.dispatcher.start();
    one.h.chats.send({ conversationId: one.chat.id, body: 'go', authorId: 'human' });
  }
  await flush();
  const here = stop.hold(new AbortController().signal), there = other.stop.hold(new AbortController().signal);
  endWork(h.services, 'This device was removed from the company.');
  assert.deepEqual([h.executor.last().request.signal.aborted, here.signal.aborted, asked], [true, true, ['claude']]);
  assert.match(String(here.signal.reason), /was removed from the company/);
  assert.deepEqual([other.h.executor.last().request.signal.aborted, there.signal.aborted], [false, false]);
  assert.equal(stop.current().stopped, false, 'no latch: in another company its agents work again');
  assert.equal(stop.hold(new AbortController().signal).signal.aborted, false, 'nor is a later call ended');
  for (const one of [h, other.h]) { one.executor.last().finish(); await flush(); await one.dispatcher.stop(); }
});
