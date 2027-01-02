// The holder's real call log and in-memory RPC. Only the devices and people are synthetic.
// Owns: the end-for-everyone question through the final stored end. Never: real audio or transport.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import type { RoomEndResult } from '../../../src/shared/model/room-end.ts';
import { callHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { requestRoomEnd } from '../../../src/runtime/calls/topics/end-room.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

async function meeting(t: TestContext, settings: ConversationSettings = { room: true }, onPhone = false) {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  const { db, services: s, clock } = f;
  t.after(() => { f.cleanup(); stopCalls(s); });
  const devices = new DevicesRepo(db);
  devices.upsert({ id: 'dev_host', name: 'Desk', kind: 'pc', role: 'home', fingerprint: 'fp_desk', addresses: [], caps: {}, status: 'online', self: true });
  const host = devices.self()!.user!;
  devices.upsert({ id: 'dev_phone', name: 'Phone', kind: 'phone', role: 'client', fingerprint: 'fp_phone', addresses: [], caps: {}, status: 'online', self: false, user: host });
  f.org.add(agent('ag_cleo', 'Cleo'));
  f.org.add(agent('ag_dax', 'Dax'));
  const numbers = createNumbers({ db, clock, ownerName: () => 'Ada' });
  Object.assign(s, {
    numbers, devices: { self: () => devices.self(), list: () => devices.list(), online: () => true },
    secrets: { redact: (text: string) => text },
  });
  const { log } = createCalls(s);
  const { id: conversationId } = f.chats.create({
    settings, createdBy: 'human', agentIds: ['ag_cleo', 'ag_dax'], lead: 'ag_cleo',
  });
  const owner = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, { kind: 'device', deviceId: 'dev_phone', secure: true });
  const holder = onPhone ? phone : owner;
  const { callId } = await holder.call<{ callId: string }>('calls.start', { conversationId, stay: 'first' });
  for (const id of ['ag_cleo', 'ag_dax']) callHub(s)!.setRole(callId, id, 'listening', 'person'); // a room opens without them
  const target = { conversationId, callId };
  const ask = (id = 'ag_cleo') => requestRoomEnd(s, conversationId, callId, id);
  const read = (client = holder) => client.call<RoomEndResult>('calls.roomEnd', { ...target, action: 'read' });
  const prompt = async () => {
    const { pending } = await read();
    assert.ok(pending);
    assert.deepEqual(Object.keys(pending).sort(), ['remainingMs', 'requestId']);
    return pending.requestId;
  };
  const end = (requestId: string, client = holder) => client.call<RoomEndResult>('calls.roomEnd', { ...target, action: 'end', requestId });
  const record = () => log.record(conversationId, callId)!;
  const beside = () => log.joinDevice(conversationId, callId, { key: 'dev_phone', name: 'Phone', personId: 'user:' + host });
  return { f, s, log, clock, numbers, host, target, owner, phone, prompt, read, ask, end, record, beside };
}

test('the agent asks; only the current holder can end, even with another device of the same person in the meeting', async t => {
  const m = await meeting(t);
  m.beside();
  assert.equal(m.ask('ag_other'), false);
  assert.equal(m.ask(), true);
  assert.equal(m.ask('ag_dax'), false);
  const id = await m.prompt();
  const agentClient = new TestClient(m.f.server, { kind: 'owner', agentId: 'ag_cleo' });
  await assert.rejects(m.end(id, agentClient));
  assert.deepEqual(await m.read(m.phone), {});
  assert.deepEqual(await m.end(id, m.phone), {});
  assert.deepEqual(await m.end('wrong'), {});
  assert.equal(m.record().endedAt, undefined);
  assert.deepEqual(await m.end(id), { ended: true });
  assert.ok(m.record().endedAt !== undefined);
  assert.deepEqual(await m.end(id), {});
  const next = await m.owner.call<{ callId: string }>('calls.start', { conversationId: m.target.conversationId });
  assert.notEqual(next.callId, m.target.callId, 'the room remains open to a fresh call');
});

test('phone holder: no second display, dismissal consumes the question, expiry and cooldown span agents', async t => {
  const m = await meeting(t, { room: true }, true);
  assert.equal(m.ask(), true);
  const id = await m.prompt();
  const aside = new TestClient(m.f.server, { kind: 'device', deviceId: 'dev_phone', secure: true, aside: true });
  await assert.rejects(m.end(id, aside));
  assert.deepEqual(await m.end(id, m.owner), {});
  assert.deepEqual(await m.phone.call('calls.roomEnd', { ...m.target, requestId: id, action: 'keep' }), { kept: true });
  assert.deepEqual(await m.end(id), {});
  assert.equal(m.ask('ag_dax'), false);
  m.clock.set(m.clock.now() + 61_000);
  assert.equal(m.ask('ag_dax'), true);
  const fresh = await m.prompt();
  assert.notEqual(fresh, id);
  assert.deepEqual(await m.end(id), {});
  m.clock.set(m.clock.now() + 31_000);
  assert.deepEqual(await m.end(fresh), {});
  assert.equal(m.record().endedAt, undefined);
});

test('a different holder cannot inherit an old confirmation, nor can the previous holder use it', async t => {
  const m = await meeting(t);
  m.beside();
  assert.equal(m.ask(), true);
  const id = await m.prompt();
  m.log.end(m.target.callId, 'pc');
  assert.equal(m.record().participant, 'device:dev_phone');
  assert.deepEqual(await m.end(id, m.phone), {});
  assert.deepEqual(await m.end(id), {});
  assert.equal(m.record().endedAt, undefined);
});

test('an agent that has left cannot keep a question alive', async t => {
  const m = await meeting(t);
  assert.equal(m.ask(), true);
  const id = await m.prompt();
  callHub(m.s)!.setRole(m.target.callId, 'ag_cleo', 'out', 'person');
  assert.deepEqual(await m.end(id), {});
  assert.equal(m.record().endedAt, undefined);
});

test('the current holder must still be a CEO or the meeting creator', async t => {
  const m = await meeting(t);
  assert.equal(m.ask(), true);
  const id = await m.prompt();
  const user = m.numbers.user(m.host)!;
  t.mock.method(m.numbers, 'user', () => ({ ...user, role: 'member', ref: 'per_ben000001' }));
  assert.deepEqual(await m.end(id), {});
  assert.equal(m.record().endedAt, undefined);
  m.clock.set(m.clock.now() + 61_000);
  assert.equal(m.ask(), false, 'a holder alone cannot be asked to decide for everyone');
});

test('a new stay on the same device cannot answer for a previous stay, also in a private meeting', async t => {
  const m = await meeting(t, { meeting: 'restricted', roomEntry: 'open' });
  assert.equal(m.ask(), true);
  const id = await m.prompt();
  const next = await m.owner.call<{ callId: string }>('calls.start', { conversationId: m.target.conversationId, stay: 'second' });
  assert.equal(next.callId, m.target.callId);
  assert.deepEqual(await m.end(id), {});
  assert.equal(m.record().endedAt, undefined);
});

test('ordinary chats have no room-end prompt', async t => {
  const m = await meeting(t, {});
  assert.equal(m.ask(), false);
  assert.deepEqual(await m.read(), {});
});

test('a call that did not actually end is not reported as ended', async t => {
  const m = await meeting(t);
  assert.equal(m.ask(), true);
  const id = await m.prompt();
  t.mock.method(m.log, 'end', () => {});
  assert.deepEqual(await m.end(id), {});
  assert.equal(m.record().endedAt, undefined);
});
