// One source of "working" (owner: an agent works exactly while it has a running run): the dispatcher's running map. A
// run is in it from its start – announced before the executor routes or the subconscious looks – to its end, whatever
// the end: done, failed, skipped, the person's Stop, the emergency stop, a crash, a shutdown, or a release after an
// ignored abort; every end is announced. Nothing about it is stored, so after a crash or restart nobody works: the runs
// left 'running' end 'interrupted' and an agent row an older version left 'working' reads as idle.
// Owns: these assertions only. Never: real engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { allActivity } from '../../../src/runtime/chat/live.ts';
import type { TurnOutcome } from '../../../src/runtime/agents/turn-types.ts';
import { ManualClock } from '../fakes.ts';
import { memoryDb, recordingBus } from '../store/helpers.ts';
import { flush, setup } from './fakes.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Tom with a chat and a running turn; `heardTom`: whether the newest agent.activity names a run of his. */
async function running(dispatcher?: (h: ReturnType<typeof setup>) => DispatcherImpl) {
  const h = setup();
  const d = dispatcher ? dispatcher(h) : h.dispatcher;
  h.services.dispatcher = d;
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  d.start();
  h.chats.send({ conversationId: chat.id, body: 'go', authorId: 'human' });
  await flush();
  const heardTom = () => (h.of('agent.activity').at(-1)?.active ?? []).some((run) => run.agentId === 'ag_tom');
  assert.ok(heardTom(), 'working');
  return { h, d, chat, heardTom, runId: d.activity()[0]!.runId };
}

test('the run counts from its start: announced before the executor runs (routing, the subconscious)', async () => {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const callsWhenHeard: number[] = [];
  h.bus.on('agent.activity', ({ active }) => { if (active.some((run) => run.agentId === 'ag_tom') && !callsWhenHeard.length) callsWhenHeard.push(h.executor.calls.length); });
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'go', authorId: 'human' });
  await flush();
  assert.deepEqual(callsWhenHeard, [0], 'working before the executor (which routes and asks the subconscious) began');
  assert.equal(h.executor.calls.length, 1);
  assert.deepEqual(allActivity(h.bus, h.dispatcher.activity()).map((run) => [run.agentId, run.chats]), [['ag_tom', [chat.id]]], 'its chat with it');
});

for (const [end, how] of [
  ['done', (r: Awaited<ReturnType<typeof running>>) => r.h.executor.last().finish()],
  ['failed', (r: Awaited<ReturnType<typeof running>>) => r.h.executor.last().finish({ status: 'failed', error: 'No model could take this.' })],
  ['skipped', (r: Awaited<ReturnType<typeof running>>) => r.h.executor.last().finish({ status: 'skipped' })],
  ['the person\'s Stop', (r: Awaited<ReturnType<typeof running>>) => { void r.d.cancelRun(r.runId); }],
  ['the emergency stop', (r: Awaited<ReturnType<typeof running>>) => { r.d.haltAll('Stopped by the person.'); }],
  ['a shutdown', (r: Awaited<ReturnType<typeof running>>) => { void r.d.stop(); }],
] as const) {
  test(`every end leaves nobody working and is announced: ${end}`, async () => {
    const r = await running();
    how(r);
    await flush();
    assert.deepEqual(r.d.activity(), []);
    assert.equal(r.heardTom(), false, 'windows, phones and the other PCs hear the end');
    assert.equal(r.h.org.get('ag_tom')!.status, 'idle', 'nothing was ever stored');
  });
}

test('every end leaves nobody working: a crash of the executor', async () => {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const starts: number[] = [];
  h.bus.on('agent.activity', ({ active }) => starts.push(active.length));
  h.executor.throwNext = true;
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'go', authorId: 'human' });
  await flush();
  assert.ok(starts.includes(1), 'it worked');
  assert.deepEqual(h.dispatcher.activity(), []);
  assert.equal(starts.at(-1), 0, 'its end is announced');
});

test('every end leaves nobody working: a turn that ignores its abort is released', async () => {
  const hung = { execute: () => new Promise<TurnOutcome>(() => {}) }; // never ends, ignores its abort
  const r = await running((h) => new DispatcherImpl({ services: () => h.services, executor: hung, releaseMs: 20 }));
  r.d.haltAll('Stopped by the person.');
  await wait(80);
  assert.deepEqual(r.d.activity(), []);
  assert.equal(r.heardTom(), false, 'released and announced');
});

test('after a crash or restart nobody works: runs left running end interrupted; an old stored "working" reads idle', () => {
  const db = memoryDb();
  const { bus } = recordingBus();
  const clock = new ManualClock(1_000);
  new AgentRepo(db).save({ ...agent('ag_tom', 'Tom') });
  db.run(`UPDATE agents SET status = 'working', status_note = 'deploying' WHERE id = 'ag_tom'`); // what an older version left
  new Journal({ db, bus, clock }).start({ id: 'run_left', agentId: 'ag_tom', trigger: 'message' });
  // the process died here; the next start:
  const journal = new Journal({ db, bus, clock });
  assert.equal(journal.reconcile().interrupted, 1);
  assert.equal(journal.get('run_left')?.status, 'interrupted');
  assert.equal(new AgentRepo(db).get('ag_tom')?.status, 'idle');
  assert.deepEqual(allActivity(bus, []), [], 'a new process starts with no running run');
});
