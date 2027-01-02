// Two isolated in-memory companies holding the same synthetic chat row; a direct function
// in place of the authenticated link. No sockets, model, sound, real device or chat.
// Owns: the personal room peer boundary, not the matching algorithm or approvals UI.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import type { RoomReply } from '../../../src/shared/model/room-topics.ts';
import { callRecordOf, callRowId, ownerPersonId, writeCallRow } from '../../../src/runtime/calls/call-row.ts';
import { granted } from '../../../src/runtime/calls/topics/admission.ts';
import { peerReply, peerTopic, registerRoomPeer } from '../../../src/runtime/calls/topics/peer.ts';
import { askQuestion } from '../../../src/runtime/calls/topics/question.ts';
import { flushRoomSpeech, replyFor, roomSpeech, topicFor } from '../../../src/runtime/calls/topics/room.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import type { PeerHandler } from '../../../src/runtime/devices/rpc-peer.ts';
import { createNumbers, giveUser } from '../../../src/runtime/numbers/index.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { agent } from '../chat/harness.ts';
import { standardSetup } from '../models/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table, settle } from '../rpc/s1-helpers.ts';

const room = 'ch_room_peer', host = 'dev_host', remote = 'dev_remote', ben = 'per_ben000001', cleo = 'ag_cleo';

async function pair(t: TestContext, settings: ConversationSettings, member = false) {
  function pc(id: string) {
    const table = s1Table();
    calls(table);
    const f = rpcFixture({ table });
    const { db, clock, services: s } = f;
    t.after(() => { f.cleanup(); if (id === host) stopCalls(s); });
    const devices = new DevicesRepo(db);
    const record = (key: string): DeviceRecord => ({
      id: key, name: key, kind: 'pc', role: 'home', status: 'online', self: key === id,
      addresses: [], fingerprint: 'fp_' + key, caps: {}, pairedAt: clock.now(),
    });
    devices.upsert({ ...record(host), ...(member && id === remote ? { joinedAs: 'employee' as const } : {}) });
    db.run(`INSERT INTO people (id, name, title, status, scopes, created_at, updated_at)
            VALUES (?, 'Ben', 'Mechanic', 'active', ?, 1, 1)`, [ben, JSON.stringify({ role: member ? 'member' : 'ceo', spaces: 'all' })]);
    const user = giveUser(db, ben, 'human', clock.now());
    devices.upsert({ ...record(remote), user, ...(member && id === host ? { personId: ben } : {}) });
    new AgentRepo(db).save(f.org.add(agent(cleo, 'Cleo', { deviceId: host })));
    const methods = new Map<string, PeerHandler>();
    Object.assign(s, {
      numbers: createNumbers({ db, clock, ownerName: () => id === host ? 'Ada' : 'Ben' }),
      devices: {
        self: () => devices.self(), list: () => devices.list(), online: () => true,
        register: (name: string, handler: PeerHandler) => methods.set(name, handler),
      },
      secrets: { redact: (text: string) => text },
    });
    if (id === host) createCalls(s);
    f.chats.create({ id: room, settings, createdBy: 'human', agentIds: [cleo], people: [ben] });
    if (id === remote && settings.meeting === 'restricted') {
      // The exact same room, as made by the first CEO on the holder.
      db.run("UPDATE conversations SET settings = json_remove(settings, '$.ownOf') WHERE id = ?", [room]);
      if (member) {
        db.run("UPDATE members SET member_id = 'owner' WHERE conversation_id = ? AND member_id = 'human'", [room]);
        db.run("UPDATE members SET member_id = 'human' WHERE conversation_id = ? AND member_id = ?", [room, ben]);
      }
    }
    return { ...f, devices, methods, s };
  }
  const a = pc(host), b = pc(remote);
  b.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', [a.chats.get(room)!.chatRef!, room]);
  // A joined member PC holds the employer's PC under the company's number once the lists arrived, before any chat does.
  if (member) b.db.run("UPDATE devices SET n = (SELECT COALESCE(MAX(n), 0) + 1 FROM devices), user_n = 1 WHERE id = ?", [host]);
  registerRoomPeer(a.s);
  const { callId } = await new TestClient(a.server, OWNER).call<{ callId: string }>('calls.start', { conversationId: room });
  const call = callRecordOf(a.s, room, callId)!;
  const row = b.chats.send({ conversationId: room, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system',
    mentions: [], body: 'Call', meta: { status: { type: 'note', text: 'Call' }, call } });
  const person = ownerPersonId(b.s), owner = ownerPersonId(a.s);
  assert.notEqual(person, owner);
  const sent: Record<string, unknown>[] = [];
  const handler = a.methods.get('calls.roomPeer')!;
  const deliver = (params: unknown, from = remote) => handler(params, from, new AbortController().signal);
  const wire = { after: (result: unknown) => result };
  Object.assign(b.s.devices, {
    async call(to: string, method: string, params: Record<string, unknown>, signal: AbortSignal, wait: number) {
      assert.equal(to, host);
      assert.equal(method, 'calls.roomPeer');
      assert.ok(wait > 0 && wait <= 5_000 && !signal.aborted);
      sent.push(params);
      return wire.after(await deliver(params));
    },
  });
  const read = () => peerTopic(b.s, room, callId);
  const reply = (choice: RoomReply) => peerReply(b.s, room, callId, choice);
  const admitted = () => granted(b.s, room, callId, 'person', person);
  const local = () => topicFor(a.s, room, callId, owner)!;
  return { a, b, callId, row, person, owner, sent, deliver, wire, read, reply, admitted, local };
}

test('a linked PC sees only its own offer, can decline or ask and needs the actual host to allow entry', async t => {
  const h = await pair(t, { room: true, roomEntry: 'ask', roomMatching: true });
  const { a, b, callId, person, owner } = h;
  const before = a.chats.members(room);
  roomSpeech(a.s, { conversationId: room, callId, personId: owner, text: 'Which of the four hydraulic valves needs to be changed?' }, async () => ({ ids: [person], topic: 'Changing a hydraulic valve' }));
  await flushRoomSpeech(a.s, callId);
  assert.equal((await h.read())?.offer, '“Changing a hydraulic valve” fits your work. Would you like to join?');
  assert.equal(h.admitted(), false);
  await h.reply({ action: 'decline' });
  assert.equal((await h.read())?.offer, undefined);
  assert.equal(h.admitted(), false);
  assert.equal(await h.reply({ action: 'request' }), 'pending');
  assert.equal((await h.read())?.state, 'pending');
  const [{ requestId }] = h.local().requests;
  const read = h.sent.at(-1)!;
  const response = await h.deliver({ ...read, personId: owner }) as { topic: { requests: unknown[] } };
  assert.deepEqual(response.topic.requests, []);
  assert.equal(await h.reply({ action: 'allow', requestId }), 'denied');
  assert.equal(await h.deliver({ ...read, op: 'reply', reply: { action: 'allow', requestId } }), null);
  assert.equal(h.local().requests.length, 1);
  replyFor(a.s, room, callId, owner, { action: 'allow', requestId });
  assert.equal(h.admitted(), false);
  assert.equal((await h.read())?.state, 'approved');
  assert.equal(h.admitted(), true);
  assert.equal(granted(b.s, room, callId, 'person', owner), false);
  assert.deepEqual(a.chats.members(room), before);
  assert.equal(callRecordOf(a.s, room, callId)?.joined?.length ?? 0, 0);
});

test('both ends check the invitation, including the member PC’s projected human row', async t => {
  const h = await pair(t, { meeting: 'restricted', roomEntry: 'ask' }, true);
  assert.equal((await h.read())?.state, 'ready');
  const params = h.sent[0];
  assert.equal(await h.deliver(params, host), null);
  assert.equal(await h.deliver(params, 'dev_unknown'), null);
  h.a.db.run('UPDATE members SET left_at = 1 WHERE conversation_id = ? AND member_id = ?', [room, ben]);
  assert.equal(await h.deliver(params), null);
  assert.equal(await h.reply({ action: 'request' }), 'denied');
  h.a.db.run('UPDATE members SET left_at = NULL WHERE conversation_id = ? AND member_id = ?', [room, ben]);
  const count = h.sent.length;
  h.b.db.run("UPDATE members SET left_at = 1 WHERE conversation_id = ? AND member_id = 'human'", [room]);
  assert.equal(await h.read(), undefined);
  assert.equal(h.sent.length, count);
});

test('an old holder answer, stale grant or a different paired identity has no effect', async t => {
  const h = await pair(t, { room: true, roomEntry: 'ask' });
  const { a, b, owner, callId } = h;
  assert.equal(await h.reply({ action: 'request' }), 'pending');
  replyFor(a.s, room, callId, owner, { action: 'allow', requestId: h.local().requests[0].requestId });
  h.wire.after = result => ({ ...(result as object), stamp: 'old call' });
  assert.equal(await h.read(), undefined);
  assert.equal(h.admitted(), false);
  h.wire.after = result => {
    writeCallRow(b.s, h.row.id, row => ({ ...row, startedAt: row.startedAt + 1 }));
    return result;
  };
  assert.equal(await h.read(), undefined);
  assert.equal(h.admitted(), false);
  const old = h.sent.at(-1);
  a.db.run('UPDATE devices SET user_n = ? WHERE id = ?', [a.devices.self()!.user!, remote]);
  assert.equal(await h.deliver(old), null);
  a.devices.patch(remote, { status: 'revoked' });
  assert.equal(await h.deliver(old), null);
  assert.equal(h.admitted(), false);
});

test('only a question shown to the present linked person can take a private reply', async t => {
  const h = await pair(t, { room: true, roomEntry: 'ask' });
  const { a, b, person, callId } = h;
  const joined = [{ pc: remote, personId: person, participant: 'device:pc', name: 'Ben' }];
  writeCallRow(a.s, callRowId(a.s, room, callId)!, row => ({ ...row, joined }));
  writeCallRow(b.s, h.row.id, row => ({ ...row, joined }));
  const present = [{ conversationId: room, callId, people: [{ id: person, kind: 'person' }] }];
  const stop = new AbortController();
  const question = 'Which gate?', text = 'East.';
  const visit = askQuestion(a.s, { room, callId, personId: person, question, agentId: cleo, runId: 'run_cleo' }, stop.signal, {
    confirmedPresence: async () => present, roomPresence: () => present, roomApproved: () => true,
    requestRoom: () => 'approved', waitForRoom: async () => 'approved',
  });
  try {
    await settle();
    const card = (await h.read())?.question;
    assert.equal(card?.text, question);
    assert.ok(card);
    assert.equal(h.local().question, undefined);
    const count = h.sent.length;
    assert.equal(await h.reply({ action: 'answer', requestId: 'wrong', text }), 'denied');
    assert.equal(await h.reply({ action: 'answer', requestId: card.id, text: 'x'.repeat(2001) }), 'denied');
    writeCallRow(b.s, h.row.id, row => ({ ...row, joined: [] }));
    assert.equal(await h.reply({ action: 'answer', requestId: card.id, text }), 'denied');
    assert.equal(h.sent.length, count, 'no private text sent after the local leg left');
    writeCallRow(b.s, h.row.id, row => ({ ...row, joined }));
    await h.reply({ action: 'answer', requestId: card.id, text });
    assert.equal((await h.read())?.question, undefined);
    stop.abort();
    assert.deepEqual(await visit, { state: 'answered', text });
    assert.equal(h.admitted(), false);
    assert.ok(!JSON.stringify(a.chats.messages(room)).includes(question));
    assert.ok(!JSON.stringify(b.chats.messages(room)).includes(text));
  } finally { stop.abort(); }
});

test('whether a plan can find who fits comes from the PC that runs the meeting, and only for those in it', async t => {
  const h = await pair(t, { room: true, roomEntry: 'open', roomMatching: true });
  const { a, b, person, callId } = h;
  const model = await standardSetup({ decisions: { available: () => true, decide: async () => { throw new Error('unexpected'); } } });
  t.after(() => model.db.close());
  const { accounts, catalog, engines, router, decisions } = model.services;
  Object.assign(a.s, { accounts, catalog, engines, router, decisions });
  assert.equal((await h.read())?.canMatch, undefined, 'not in it yet');
  const joined = [{ pc: remote, personId: person, participant: 'device:pc', name: 'Ben' }];
  writeCallRow(a.s, callRowId(a.s, room, callId)!, row => ({ ...row, joined }));
  writeCallRow(b.s, h.row.id, row => ({ ...row, joined }));
  assert.equal((await h.read())?.canMatch, true);
  h.wire.after = result => { const r = result as { topic: object }; return { ...r, topic: { ...r.topic, canMatch: 'yes' } }; };
  assert.equal((await h.read())?.canMatch, undefined, 'only a plain true counts');
  h.wire.after = result => result;
  decisions.available = () => false;
  assert.equal((await h.read())?.canMatch, undefined, 'its plan cannot, whatever this PC has');
});
