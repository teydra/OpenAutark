// Umzug 21.11.2026 – an agent moves to another of the person's PCs (agents/move.ts, dispatcher.leave, agents.update
// device): the own turn ends at its next tool boundary with a continue-wake and its wakes wait in the queue; agents.update
// moves an agent with its record – refused while the PC is out of reach, the result says what happens –, the PC it leaves
// sends the record first and only then the wakes, the PC it reaches drops its stale native sessions and the agent reads
// one line about it; noteMove keeps one move line among the other notes; the environment line names it. Round 2: the new
// PC asks the old one for the hand-over (agents.handover) and starts no turn until it answers – only after its turn ended
// and its record is on the new PC –, goes on when the link drops, asks nothing of an offline PC; the app's "Works on"
// refuses an unreachable PC with the tool's reason.
// Owns: these assertions only. Never: real engines, network or timers of the app.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { CUT_NOTE, HANDOVER_METHOD, isArriving, isLeaving, noteMove, startMoves } from '../../../src/runtime/agents/move.ts';
import { updateAgent } from '../../../src/runtime/rpc/handlers/org.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { PeerHandler } from '../../../src/runtime/devices/rpc-peer.ts';
import { MemoryLogger } from '../fakes.ts';
import { saveRepairNotes, takeRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import { homeElsewhere } from '../../../src/runtime/devices/sync/home.ts';
import { agentTools, OWN_MOVE_IN_PART } from '../../../src/runtime/tools/builtin/agents.ts';
import { companiesLine } from '../../../src/runtime/context/environment.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { link, makePc, Net, settle, type Pc } from '../devices/sync-net.ts';
import { registerHome } from '../../../src/runtime/devices/sync/kinds/homes.ts';

const pc = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({
  id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra,
});

/** Tom works in a chat on this PC (the dispatcher's rig); his row then says Tower. */
async function working() {
  const h = setup();
  const repo = new DevicesRepo(h.db);
  repo.upsert(pc('dev_here', { self: true }));
  repo.upsert(pc('dev_tower'));
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();
  h.chats.send({ conversationId: chat.id, body: 'Render the intro on the Tower.', authorId: 'human' });
  await flush();
  const first = h.executor.last();
  h.org.add({ ...h.org.require('ag_tom'), deviceId: 'dev_tower' });
  return { h, chat, first };
}

test('leave: a move stops the work at once like the Stop – a long call in flight is cut, and it is over fast', async () => {
  const { h, first } = await working();
  h.dispatcher.setCall({ agentId: 'ag_tom', runId: first.request.runId, callId: 'call_render' }, true); // a 4-minute render
  const left = h.dispatcher.leave('ag_tom', CUT_NOTE);
  assert.equal(first.request.signal.aborted, true, 'the call in flight is cut through its signal');
  assert.equal(await left, true, 'over without waiting for the call');
  assert.equal(first.request.control.stopKind, 'urgent', 'its wakes are kept, the task is not paused');
});

test('leave: the own agents.update call is not cut – the turn ends right after it, with a continue-wake; its wakes wait', async () => {
  const { h, chat, first } = await working();
  const ctx = { agentId: 'ag_tom', runId: first.request.runId, callId: 'call_move' };
  h.dispatcher.setCall(ctx, true); // agents.update itself is in flight
  const left = h.dispatcher.leave('ag_tom', CUT_NOTE, first.request.runId);
  await flush();
  assert.equal(first.request.signal.aborted, false, 'never inside its own call');
  h.dispatcher.setCall(ctx, false); // the call returned: its result is kept, then the cut
  assert.equal(await left, true);
  assert.equal(first.request.control.stopKind, 'urgent');
  await flush();
  assert.equal(h.executor.calls.length, 1, 'no turn of Tom here any more');
  const waiting = h.wakeRows().filter((wake) => wake.agent_id === 'ag_tom');
  assert.ok(waiting.length >= 1, 'the wakes wait, unclaimed, for the hand-over');
  assert.ok(waiting.some((wake) => wake.note?.includes(CUT_NOTE) && wake.conversation_id === chat.id), 'a continue-wake in that chat carries the note');
  assert.equal(await h.dispatcher.leave('ag_tom', CUT_NOTE), false, 'nothing runs: nothing to end');
});

test('noteMove: the newest line of each kind among the other notes – a newer one of the same kind replaces the older', () => {
  const h = harness();
  saveRepairNotes(h.services, 'ag_tom', 'main', ['A block was not posted.']);
  noteMove(h.services, 'ag_tom', 'Since 09:00 I run on Tower, moved from Laptop.', 'arrival');
  noteMove(h.services, 'ag_tom', 'Since 09:05 I run on Tower, moved from Attic.', 'arrival');
  assert.deepEqual(takeRepairNotes(h.services, 'ag_tom', 'main'), [
    'A block was not posted.', 'Since 09:05 I run on Tower, moved from Attic.',
  ], 'the newest of its kind');
});

/** The dispatcher's rig with Tom on dev_a (one of my PCs) and a devices fake whose hand-over answer the test gives. */
function arrival(online: boolean) {
  const h = setup();
  const repo = new DevicesRepo(h.db);
  repo.upsert(pc('dev_here', { self: true }));
  repo.upsert(pc('dev_a'));
  const log = new MemoryLogger();
  h.services.log = log;
  const calls: Array<{ to: string; method: string; params: unknown }> = [];
  let answer!: { resolve: (value: unknown) => void; reject: (error: Error) => void };
  h.services.devices = {
    self: () => repo.self()!, list: () => repo.list(), online: (id: string) => online && id === 'dev_a',
    call: (to: string, method: string, params: unknown) => { calls.push({ to, method, params }); return new Promise((resolve, reject) => { answer = { resolve, reject }; }); },
  } as unknown as RuntimeServices['devices'];
  h.org.add(agent('ag_tom', 'Tom', { deviceId: 'dev_a' }));
  const off = startMoves(h.services);
  h.dispatcher.start();
  const arrive = () => { h.bus.emit('agent.upserted', h.org.add({ ...h.org.require('ag_tom'), deviceId: undefined })); };
  return { h, log, calls, answer: () => answer, arrive, off };
}

test('arrival: the first turn waits for the answer of the PC it came from, then runs; a dropped link goes on anyway', async () => {
  const { h, calls, answer, arrive, off } = arrival(true);
  arrive();
  h.wakes.wake({ agentId: 'ag_tom', reason: 'manual', note: 'go on' });
  await flush();
  assert.deepEqual(calls, [{ to: 'dev_a', method: HANDOVER_METHOD, params: { agentId: 'ag_tom' } }]);
  assert.equal(isArriving(h.services, 'ag_tom'), true);
  assert.equal(h.executor.calls.length, 0, 'no turn before the old PC is done');
  answer().resolve({ ok: true });
  await flush();
  assert.equal(isArriving(h.services, 'ag_tom'), false);
  assert.equal(h.executor.calls.length, 1, 'then its turn runs here');
  off();

  const dropped = arrival(true);
  dropped.arrive();
  dropped.h.wakes.wake({ agentId: 'ag_tom', reason: 'manual' });
  await flush();
  assert.equal(dropped.h.executor.calls.length, 0);
  dropped.answer().reject(new Error('the link closed'));
  await flush();
  assert.equal(dropped.h.executor.calls.length, 1, 'it goes on with what is here');
  assert.ok(dropped.log.entries.some((entry) => entry.message === 'hand-over not answered, going on with what is here'));
  dropped.off();
});

test('arrival from a PC that is offline (moved by command): no request, the turn runs at once', async () => {
  const { h, calls, arrive, off } = arrival(false);
  arrive();
  h.wakes.wake({ agentId: 'ag_tom', reason: 'manual' });
  await flush();
  assert.deepEqual(calls, []);
  assert.equal(h.executor.calls.length, 1);
  off();
});

test('a hand-over that did not come is asked for again when that PC is online and after a restart, until it answers', async () => {
  const { h, calls, answer, arrive, off } = arrival(false);
  const online = () => h.bus.emit('device.upserted', pc('dev_a'));
  arrive();
  await flush();
  assert.equal(calls.length, 0, 'that PC is offline');
  h.services.devices.online = (id: string) => id === 'dev_a';
  online();
  online();
  assert.deepEqual(calls, [{ to: 'dev_a', method: HANDOVER_METHOD, params: { agentId: 'ag_tom' } }], 'asked once while the answer is open');
  answer().reject(new Error('the link closed'));
  await flush();
  off();
  const offAgain = startMoves(h.services); // a restart
  assert.equal(calls.length, 2, 'still owed');
  answer().resolve({ ok: true, notes: ['A block was not posted.'] });
  await flush();
  assert.ok(takeRepairNotes(h.services, 'ag_tom', 'main').includes('A block was not posted.'), 'what it hands over is kept');
  online();
  offAgain();
  startMoves(h.services)();
  assert.equal(calls.length, 2, 'answered: never asked again');
});

test('the environment line: my record goes with me; I move only when moved, never by myself while my PC is off', () => {
  const h = harness();
  const repo = new DevicesRepo(h.db);
  repo.upsert(pc('dev_n', { self: true }));
  repo.upsert(pc('dev_t', { name: 'Tower' }));
  const services = {
    db: h.db,
    host: { app: {} },
    devices: { list: () => [{ id: 'dev_t', name: 'Tower', kind: 'pc', self: false, status: 'online' }], online: () => true },
  } as unknown as RuntimeServices;
  assert.match(companiesLine(services, new Set(), { id: 'ag_tom' }), /Linked PCs: Tower \(online\) – my chats, tasks and memory are on the PC I work on; I move to another PC only when moved \(agents\.update device\), never by myself while mine is off\.$/);
  assert.doesNotMatch(companiesLine(services, new Set()), /memory are on/, 'without the agent: the line as before');
});
