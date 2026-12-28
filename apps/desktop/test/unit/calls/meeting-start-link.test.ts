// The two windows use calls.start without a call id. Only the normal filtered sync brings a row to the
// employee; neither the reservation nor the join note gets a shortcut to the other PC's chat.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { callDevices, callHolder, callRecord, callState } from '../../../src/shared/model/call.ts';
import { soundLeg } from '../../../src/shared/model/call-audio.ts';
import { grantRoom } from '../../../src/runtime/calls/topics/admission.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { PeopleService } from '../../../src/runtime/people/service.ts';
import { register } from '../../../src/runtime/rpc/handlers/calls.ts';
import { HandlerTable, type Handler, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { link, makePc, Net, settle, type Pc } from '../devices/sync-net.ts';
import { ClockTimers } from './live-fixture.ts';

const LENA = 'per_lena000001';
const table = new HandlerTable();
register(table);
const start = table.get('calls.start')!.handler as Handler<'calls.start'>;

async function meeting(t: TestContext, direct = true) {
  const net = new Net();
  const kim = makePc(net, 'dev_kim'), lena = makePc(net, 'dev_lena');
  link(kim, lena, LENA);
  kim.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const chat = kim.h.chats.create({
    agentIds: [], people: [LENA], createdBy: 'human', title: 'Review', settings: { meeting: 'restricted', ...(direct ? { roomEntry: 'open' as const } : {}) },
  });
  await settle();
  assert.ok(chat.chatRef);
  assert.equal(lena.h.chats.get(chat.id)?.chatRef, chat.chatRef);

  for (const pc of [kim, lena]) {
    const { services, db, clock } = pc.h;
    // link sets FakeNumbers; call legs prove their person from the corresponding stored device row.
    for (const peer of [kim, lena]) db.run('UPDATE devices SET user_n = ? WHERE id = ?', [peer.device.user, peer.id]);
    Object.assign(services, { people: new PeopleService({ db, clock, bus: services.bus, log: services.log, settings: services.settings, services: () => services }) });
    Object.assign(services.devices, { register: pc.handlers.set.bind(pc.handlers) });
    createCalls(services, { timers: new ClockTimers(clock) });
    t.after(() => { stopCalls(services); pc.detach(); });
  }

  const ctx = (pc: Pc): HandlerContext => ({
    services: pc.h.services, scope: { kind: 'owner', person: true }, signal: new AbortController().signal,
    topics: new Set(), extras: {} as HandlerContext['extras'],
  });
  const target = { conversationId: chat.id, chatRef: chat.chatRef };
  const join = (pc: Pc, callId?: string) => start({ ...target, stay: pc.id, ...(callId ? { callId } : {}) }, ctx(pc));
  const realtime = () => (table.get('calls.realtimeOpen')!.handler as Handler<'calls.realtimeOpen'>)(target, ctx(lena));
  const rows = (pc: Pc) => pc.h.chats.messages(chat.id, { limit: 100 }).map(callRecord).filter((row) => row !== undefined);
  const check = (id: string, present: Pc[]) => {
    for (const pc of [kim, lena]) {
      const records = rows(pc);
      assert.deepEqual(records.map((row) => [row.id, row.pc, callState(row, pc.h.clock.now())]), [[id, kim.id, 'running']]);
      const row = records[0];
      assert.deepEqual(callDevices(row).map(callHolder).sort(), present.map((one) => one.id + '/device:pc').sort());
      for (const one of present) assert.equal(soundLeg(row, 'user:' + one.device.user), one.id + '/device:pc');
    }
  };
  return { kim, lena, join, rows, check, realtime, chat };
}

test('a realtime probe on the linked PC leaves no call behind before ordinary Join', async (t) => {
  const { kim, lena, realtime, rows } = await meeting(t);
  await assert.rejects(async () => realtime(), /company PC holds this meeting/);
  await settle();
  assert.deepEqual(rows(kim), []);
  assert.deepEqual(rows(lena), []);
});

test('simultaneous Join: the company row is still missing on the invited PC when it taps', async (t) => {
  const { kim, lena, join, rows, check } = await meeting(t);
  const owner = join(kim);
  // Same turn, before sync gets to pull the new row.
  assert.equal(rows(kim).length, 1);
  assert.deepEqual(rows(lena), []);
  const [a, b] = await Promise.all([owner, join(lena)]);
  assert.equal(a.callId, b.callId);
  await settle();
  check(a.callId, [kim, lena]);
});

test('invited PC joins first: no window on the company PC joins until its own tap', async (t) => {
  const { kim, lena, join, check } = await meeting(t);
  const first = await join(lena);
  await settle();
  check(first.callId, [lena]);
  assert.equal((await join(kim)).callId, first.callId);
  await settle();
  check(first.callId, [kim, lena]);
});

test('default restricted entry: no call before the host, then only an approved tap joins', async (t) => {
  const { kim, lena, join, rows, check, chat } = await meeting(t, false);
  await assert.rejects(async () => join(lena), /Wait for the host/);
  await settle();
  assert.deepEqual(rows(kim), []);
  assert.deepEqual(rows(lena), []);
  const { callId } = await join(kim);
  await settle();
  await assert.rejects(async () => join(lena, callId), /Ask to join/);
  await settle();
  check(callId, [kim]);
  // The actual request, decision and both sides of the grant are covered in room-topics-peer.
  for (const pc of [kim, lena]) grantRoom(pc.h.services, chat.id, callId, 'person', 'user:' + lena.device.user);
  check(callId, [kim]);
  assert.equal((await join(lena, callId)).callId, callId);
  await settle();
  check(callId, [kim, lena]);
});
