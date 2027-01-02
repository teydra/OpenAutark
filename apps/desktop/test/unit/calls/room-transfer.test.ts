// Two isolated copies of the same room and its real call row, logs and hubs.
// Owns: PC switches, including a leave after the new PC's last snapshot.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { callRowId, ownerPersonId, writeCallRow } from '../../../src/runtime/calls/call-row.ts';
import { callHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { granted, grantRoom } from '../../../src/runtime/calls/topics/admission.ts';
import { peerReply, peerTopic } from '../../../src/runtime/calls/topics/peer.ts';
import { flushRoomSpeech, replyFor, requestRoom, roomSpeech, topicFor } from '../../../src/runtime/calls/topics/room.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import type { PeerHandler } from '../../../src/runtime/devices/rpc-peer.ts';
import { readRow, TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { createNumbers, giveUser } from '../../../src/runtime/numbers/index.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { agent, FakeTimers } from '../chat/harness.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';

const chat = 'ch_transfer', ada = 'ag_ada', ben = 'ag_ben', kim = 'ag_kim';
const desk = 'dev_desk', laptop = 'dev_laptop';

function pc(t: TestContext, id: string, outsideLink?: string, company = false) {
  const f = rpcFixture();
  const { db, clock, services: s } = f;
  t.after(() => { stopCalls(s); f.cleanup(); });
  const repo = new DevicesRepo(db);
  for (const key of [desk, laptop]) repo.upsert({
    id: key, name: key, kind: 'pc', role: 'home', status: 'online', self: key === id,
    addresses: [], fingerprint: 'fp_' + key, caps: {}, pairedAt: clock.now(),
  });
  const handlers = new Map<string, PeerHandler>();
  const sent: unknown[] = [];
  Object.assign(s, {
    numbers: createNumbers({ db, clock, ownerName: () => 'Ann' }),
    devices: {
      self: () => repo.self(), list: () => repo.list(), online: () => true,
      register: (name: string, handler: PeerHandler) => handlers.set(name, handler),
      async call(to: string, method: string, params: unknown) {
        if (to === laptop && method === 'calls.roomTransfer') sent.push(params);
      },
    },
    secrets: { redact: (text: string) => text },
  });
  for (const key of [ada, ben, kim]) new AgentRepo(db).save(f.org.add(agent(key, key, { deviceId: desk })));
  f.chats.create({ id: chat, settings: company ? { room: true, roomMatching: true } : { meeting: 'restricted', roomEntry: 'ask', outsideLink },
    createdBy: 'human', agentIds: [ada, ben, kim] });
  const { log } = createCalls(s, { timers: new FakeTimers() });
  const device = { key: 'pc', name: id, personId: ownerPersonId(s) };
  return { s, log, device, clock, handlers, sent, repo, hub: callHub(s)! };
}

function pair(t: TestContext, outsideLink?: string, seat = true, company = false) {
  const a = pc(t, desk, outsideLink, company), b = pc(t, laptop, outsideLink, company);
  b.s.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', [a.s.chats.get(chat)!.chatRef!, chat]);
  assert.equal(a.device.personId, b.device.personId);
  const call = a.log.start(chat, a.device);
  if (seat) for (const id of [ada, ben, kim]) {
    grantRoom(a.s, chat, call, 'agent', id);
    a.hub.setRole(call, id, id === ben ? 'listening' : 'in', 'person');
  }
  const row = callRowId(a.s, chat, call)!;
  const table = TABLE.get('messages')!;
  function sync(back: boolean, from = back ? laptop : desk) {
    const [source, target] = back ? [b, a] : [a, b];
    const ctx = { s: target.s, first: false, from };
    const existed = !!callRowId(target.s, chat, call);
    table.write!(readRow(source.s, table, row, from)!, ctx, existed);
    table.emit!(row, ctx, existed);
  }
  sync(false);
  if (seat) a.hub.setRole(call, kim, 'out', 'agent:ag_kim');
  const role = (id: string) => b.hub.state(call)?.agents.find(agent => agent.agentId === id)?.role;
  const approved = (id: string) => granted(b.s, chat, call, 'agent', id);
  const take = () => b.log.attach(chat, call, b.device, { handoff: true });
  const receive = (from = desk) => b.handlers.get('calls.roomTransfer')!(a.sent[0], from, new AbortController().signal);
  return { a, b, call, sync, role, approved, take, receive };
}

test('the speaker and listener follow a same-person take; a stale picture never seats the one who left', async t => {
  const { a, b, call, sync, role, approved, take, receive } = pair(t);
  assert.ok(b.log.record(chat, call)?.present?.includes(kim));
  assert.equal(take().kind, 'take');
  assert.equal(role(ada), 'out', 'the new hub opens before the previous PC sees the take');
  assert.equal(approved(ada), false);
  sync(true);
  assert.equal(granted(a.s, chat, call, 'agent', ada), false, 'the old holder cleared its grants');
  assert.equal(a.sent.length, 1);
  await receive('dev_elsewhere');
  assert.equal(approved(ada), false);
  await receive();
  assert.equal(role(ada), 'in');
  assert.equal(role(ben), 'listening');
  assert.equal(approved(kim), false);
  assert.equal(role(kim), 'out');
  b.hub.setRole(call, ada, 'out', 'agent:ag_ada');
  await receive();
  assert.equal(role(ada), 'out');
  b.log.end(call);
  assert.equal(approved(ada), false);
});

test('a link meeting still has a door and carries approved seats on a take', async t => {
  const { a, b, call, sync, take, receive, approved } = pair(t, 'https://meet.google.com/abc-defg-hij');
  assert.equal(topicFor(a.s, chat, call, a.device.personId)?.state, 'inside');
  assert.equal(take().kind, 'take');
  sync(true);
  await receive();
  assert.equal(approved(ada), true);
  assert.equal(approved(kim), false);
  assert.equal(b.log.record(chat, call)?.pc, laptop);
});

test('returning on the other PC restores host admission only while that PC is inside', async t => {
  const { a, b, call, sync } = pair(t, undefined, false);
  const owner = a.device.personId, row = callRowId(a.s, chat, call)!;
  const read = () => peerTopic(b.s, chat, call);
  const allow = (requestId: string) => peerReply(b.s, chat, call, { action: 'allow', requestId });
  const handler = a.handlers.get('calls.roomPeer')!;
  Object.assign(b.s.devices, {
    call: (to: string, method: string, params: unknown) =>
      to === desk && method === 'calls.roomPeer' ? handler(params, laptop, new AbortController().signal) : undefined,
  });
  assert.equal(requestRoom(a.s, chat, call, ada), 'pending');
  const [{ requestId }] = topicFor(a.s, chat, call, owner)!.requests;
  assert.deepEqual((await read())?.requests, [], 'own PC, not in the meeting');
  assert.equal(await allow(requestId), 'denied');

  // The desk is holding the row for another participant, not a local seat.
  const guest = { participant: 'device:pc', pc: 'dev_guest', name: 'Guest', personId: 'user:32' };
  writeCallRow(a.s, row, r => ({ ...r, holderOut: true, joined: [guest] }));
  sync(false);
  assert.equal(requestRoom(a.s, chat, call, ben), 'denied');
  assert.equal(b.log.attach(chat, call, b.device).kind, 'join');
  const here = { participant: 'device:pc', pc: laptop, name: 'Laptop', personId: owner };
  writeCallRow(a.s, row, r => ({ ...r, joined: [guest, here] }));
  sync(false);
  assert.equal(requestRoom(a.s, chat, call, ben), 'pending');
  assert.deepEqual(topicFor(a.s, chat, call, owner)?.requests, [], 'desk is still out');
  const requests = (await read())!.requests;
  assert.equal(requests.length, 2);
  assert.equal(await allow(requestId), 'approved');
  assert.ok(granted(a.s, chat, call, 'agent', ada));
  b.log.end(call, b.device.key);
  assert.equal(await allow(requests[1].requestId), 'denied', 'desk row has not caught up yet');
  assert.equal(granted(a.s, chat, call, 'agent', ben), false);
});

function colleague({ s, clock }: ReturnType<typeof pc>, id = 'per_lee000001') {
  s.db.run(`INSERT INTO people (id, name, title, status, scopes, created_at, updated_at)
    VALUES (?, ?, 'Engineer', 'active', '{"spaces":"all","role":"ceo"}', 0, 0)`, [id, id === 'per_lee000001' ? 'Lee' : 'Ali']);
  return 'user:' + giveUser(s.db, id, 'human', clock.now());
}

for (const ack of ['empty', 'lost', 'late']) {
  test('a take needs a confirmed history of offers: ' + ack, async t => {
    const { a, b, call, sync, take, receive } = pair(t, undefined, false, true);
    const who = colleague(a);
    assert.equal(who, colleague(b));
    assert.equal(take().kind, 'take');
    sync(true);
    assert.equal(a.sent.length, 1, 'confirm even an empty history');
    if (ack === 'empty') await receive();
    b.clock.set(b.clock.now() + 16_000);
    if (ack === 'late') await receive();
    let matches = 0;
    async function discuss() {
      roomSpeech(b.s, { conversationId: chat, callId: call, personId: b.device.personId,
        text: 'Which engineer can advise on a new water sensor?' }, async () => { matches++; return { ids: [who] }; });
      await flushRoomSpeech(b.s, call);
    }
    await discuss();
    assert.equal(matches, 0, 'taking does not reset the one-minute rate limit');
    b.clock.set(b.clock.now() + 45_000);
    await discuss();
    assert.equal(matches, ack === 'empty' ? 1 : 0);
    assert.equal(!!topicFor(b.s, chat, call, who)?.offer, ack === 'empty');
  });
}

test('an open room keeps a declined offer dismissed when the same person moves to a second PC', async t => {
  const { a, b, call, sync, take, receive } = pair(t, undefined, false, true);
  const who = colleague(a);
  assert.equal(who, colleague(b));
  const other = colleague(a, 'per_ali000002');
  assert.equal(other, colleague(b, 'per_ali000002'));
  const speech = { conversationId: chat, callId: call, personId: a.device.personId, text: 'Which engineer can advise on a new water sensor?' };
  roomSpeech(a.s, speech, async () => ({ ids: [who] }));
  await flushRoomSpeech(a.s, call);
  assert.ok(topicFor(a.s, chat, call, who)?.offer);
  assert.equal(replyFor(a.s, chat, call, who, { action: 'decline' }), 'approved');
  assert.equal(take().kind, 'take');
  sync(true);
  assert.equal(a.sent.length, 1);
  assert.ok(!JSON.stringify(a.sent).includes(speech.text));
  const choices: string[][] = [];
  roomSpeech(b.s, speech, async (_s, _text, candidates) => { choices.push(candidates.map(c => c.id)); return { ids: [] }; });
  await flushRoomSpeech(b.s, call);
  assert.equal(choices.length, 0, 'wait for the old PC before making another offer');
  await receive();
  b.clock.set(b.clock.now() + 61_000);
  await flushRoomSpeech(b.s, call);
  assert.equal(choices.length, 1);
  assert.ok(choices[0].includes(other));
  assert.ok(!choices[0].includes(who));
  assert.equal(topicFor(b.s, chat, call, who)?.offer, undefined);
});

test('a change at the new holder takes priority over a delayed transfer', async t => {
  const { b, call, sync, role, approved, take, receive } = pair(t);
  take();
  sync(true);
  b.s.db.run('UPDATE members SET left_at=2 WHERE conversation_id=? AND member_id=?', [chat, ada]);
  b.hub.setRole(call, ben, 'knocking', 'person');
  await receive();
  assert.equal(approved(ada), false);
  assert.equal(approved(ben), false);
  assert.equal(role(ben), 'knocking');
});

for (const why of ['old app', 'expired', 'unlinked', 'ended', 'wrong source']) {
  test('no grant from a stale or untrusted takeover: ' + why, async t => {
    const { a, b, call, sync, approved, take, receive } = pair(t);
    take();
    if (why === 'old app') return assert.equal(approved(ada), false);
    sync(true, why === 'wrong source' ? 'dev_other' : laptop);
    if (why === 'wrong source') return assert.equal(a.sent.length, 0);
    assert.equal(a.sent.length, 1);
    if (why === 'expired') b.clock.set(b.clock.now() + 16_000);
    if (why === 'unlinked') b.repo.patch(desk, { status: 'revoked', revokedAt: b.clock.now() });
    if (why === 'ended') b.log.end(call);
    await receive();
    assert.equal(approved(ada), false);
  });
}
