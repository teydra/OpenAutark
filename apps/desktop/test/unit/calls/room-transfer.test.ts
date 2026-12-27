// Two isolated copies of the same room and its real call row, logs and hubs.
// Owns: PC switches, including a leave after the new PC's last snapshot.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { callRowId, ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { callHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { granted, grantRoom } from '../../../src/runtime/calls/topics/admission.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import type { PeerHandler } from '../../../src/runtime/devices/rpc-peer.ts';
import { readRow, TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { agent, FakeTimers } from '../chat/harness.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';

const chat = 'ch_transfer', ada = 'ag_ada', ben = 'ag_ben', kim = 'ag_kim';
const desk = 'dev_desk', laptop = 'dev_laptop';

function pc(t: TestContext, id: string) {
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
  f.chats.create({ id: chat, settings: { meeting: 'restricted', roomEntry: 'ask' },
    createdBy: 'human', agentIds: [ada, ben, kim] });
  const { log } = createCalls(s, { timers: new FakeTimers() });
  const device = { key: 'pc', name: id, personId: ownerPersonId(s) };
  return { s, log, device, clock, handlers, sent, repo, hub: callHub(s)! };
}

function pair(t: TestContext) {
  const a = pc(t, desk), b = pc(t, laptop);
  b.s.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', [a.s.chats.get(chat)!.chatRef!, chat]);
  assert.equal(a.device.personId, b.device.personId);
  const call = a.log.start(chat, a.device);
  for (const id of [ada, ben, kim]) {
    grantRoom(a.s, chat, call, 'agent', id);
    a.hub.setRole(call, id, id === ben ? 'listening' : 'in', 'person');
  }
  const row = callRowId(a.s, chat, call)!;
  const table = TABLE.get('messages')!;
  function sync(back: boolean, from = back ? laptop : desk) {
    const [source, target] = back ? [b, a] : [a, b];
    const ctx = { s: target.s, first: false, from };
    table.write!(readRow(source.s, table, row, from)!, ctx, back);
    table.emit!(row, ctx, back);
  }
  sync(false);
  a.hub.setRole(call, kim, 'out', 'agent:ag_kim');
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
