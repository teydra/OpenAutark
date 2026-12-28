// A real holder, an employee's linked PC and no network, devices or voice.
// Owns: admission before chat membership and the holder's place while away.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { callDevices } from '../../../src/shared/model/call.ts';
import { servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { grantRoom } from '../../../src/runtime/calls/topics/admission.ts';
import { replyFor, requestRoom, roomApproved, topicFor } from '../../../src/runtime/calls/topics/room.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers, giveUser } from '../../../src/runtime/numbers/index.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { agent } from '../chat/harness.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';

const BEN = 'per_ben000001', CLEO = 'ag_cleo';

function meeting(t: TestContext) {
  const f = rpcFixture();
  const { db, services: s, clock } = f;
  t.after(() => { stopCalls(s); f.cleanup(); });
  const devices = new DevicesRepo(db);
  const pc = { kind: 'pc', role: 'home', caps: {}, status: 'online' } as const;
  devices.upsert({ ...pc, addresses: [], id: 'dev_host', name: 'Desk', fingerprint: 'fp_desk', self: true });
  db.run(`INSERT INTO people (id, name, title, status, scopes, created_at, updated_at)
    VALUES (?, 'Ben', 'Engineer', 'active', '{"spaces":"all","role":"member"}', 0, 0)`, [BEN]);
  const user = giveUser(db, BEN, 'human', clock.now());
  devices.upsert({ ...pc, addresses: [], id: 'dev_ben', name: 'Ben', fingerprint: 'fp_ben', self: false, personId: BEN, user });
  new AgentRepo(db).save(f.org.add(agent(CLEO, 'Cleo', { deviceId: 'dev_host' })));
  Object.assign(s, {
    numbers: createNumbers({ db, clock, ownerName: () => 'Ada' }),
    devices: { self: () => devices.self(), list: () => devices.list(), online: () => true },
    secrets: { redact: (text: string) => text },
  });
  const { log } = createCalls(s);
  const { id: chat } = f.chats.create({ createdBy: 'human', agentIds: [], settings: { room: true, roomEntry: 'ask' } });
  const host = ownerPersonId(s), ben = 'user:' + user;
  const call = log.start(chat, { key: 'pc', name: 'Desk', personId: host });
  const row = () => log.record(chat, call)!;
  const member = () => f.chats.members(chat).some(m => m.memberId === BEN && m.leftAt === undefined);
  const note = (left = false) => servePeer(s, {
    op: 'note', conversationId: chat, callId: call, left,
    device: { participant: 'device:pc', name: 'Laptop', pc: 'dev_ben', personId: host }, // ignored: identity comes from the PC
  }, 'dev_ben', log);
  return { s, log, chat, call, row, host, ben, member, note };
}

test('older peer: a refused join neither enrolls an employee nor writes a join note', t => {
  const { s, chat, call, row, host, ben, member, note } = meeting(t);
  const before = s.chats.messages(chat).length;
  assert.equal(member(), false);
  assert.throws(() => note(), { code: 'forbidden' });
  assert.throws(() => note(true), { code: 'forbidden' });
  assert.equal(member(), false);
  assert.equal(s.chats.messages(chat).length, before);
  assert.deepEqual(callDevices(row()).map(d => d.personId), [host]);
  grantRoom(s, chat, call, 'person', ben);
  note();
  assert.equal(member(), true);
  assert.deepEqual(callDevices(row()).map(d => d.personId), [host, ben]);
});

for (const key of ['pc', 'phone']) test('starter can return and approve on ' + key + ' while the employee stays', t => {
  const { s, log, chat, call, row, host, ben, note } = meeting(t);
  grantRoom(s, chat, call, 'person', ben);
  note();
  log.end(call, 'pc');
  assert.equal(row().holderOut, true);
  assert.deepEqual(callDevices(row()).map(d => d.personId), [ben]);
  assert.equal(topicFor(s, chat, call, host)?.state, 'approved');
  assert.equal(replyFor(s, chat, call, host, { action: 'request' }), 'approved');
  assert.equal(requestRoom(s, chat, call, CLEO), 'denied', 'no present approver');
  assert.throws(() => log.attach(chat, call, { key: 'other', name: 'Desk', personId: 'user:999' }), { code: 'forbidden' });

  log.attach(chat, call, { key, name: key, personId: host });
  assert.equal(topicFor(s, chat, call, host)?.state, 'inside');
  assert.equal(requestRoom(s, chat, call, CLEO), 'pending');
  const [{ requestId }] = topicFor(s, chat, call, host)!.requests;
  replyFor(s, chat, call, host, { action: 'allow', requestId });
  assert.equal(roomApproved(s, chat, call, CLEO), true);
  assert.ok(callDevices(row()).some(d => d.personId === ben));
});
