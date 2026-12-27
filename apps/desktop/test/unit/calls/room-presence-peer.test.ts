// The sync carries a message, never a forever-live person. Two in-memory PCs,
// real logs, live hubs and mesh handlers. No microphone, provider or socket.
// Owns: permission and freshness at both ends of a delayed read.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { callHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { confirmedPresence } from '../../../src/runtime/calls/topics/presence.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { readRow, TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { agent, FakeTimers, harness } from '../chat/harness.ts';

const room = 'ch_supper', viewer = 'ag_anne', other = 'ag_jan';
type Handler = (params: unknown, from: string) => Promise<unknown>;

function pc(t: TestContext, id: string, restricted: boolean) {
  const h = harness();
  h.org.add(agent(viewer, 'Anne'));
  h.org.add(agent(other, 'Jan'));
  const repo = new DevicesRepo(h.db);
  for (const key of ['dev_a', 'dev_b']) repo.upsert({
    id: key, name: key, kind: 'pc', role: 'home', fingerprint: 'fp_' + key,
    addresses: [], caps: {}, status: 'online', self: key === id,
  });
  const handlers = new Map<string, Handler>();
  const devices = {
    online: (_pc: string) => true, list: () => repo.list(), self: () => repo.self(),
    register: (name: string, handler: Handler) => handlers.set(name, handler),
    call: async (_pc: string, _name: string, _params: unknown): Promise<unknown> => null,
  };
  Object.assign(h.services, { devices, settings: { get: () => ({ profile: { name: 'Kim', timezone: 'UTC' } }) } });
  h.chats.create({ id: room, title: 'Supper', agentIds: [viewer, other], createdBy: HUMAN_ID,
    settings: restricted ? { meeting: 'restricted' } : { room: true } });
  const s = h.services as RuntimeServices;
  const { log } = createCalls(s, { timers: new FakeTimers() });
  t.after(() => stopCalls(s));
  const withdraw = () => h.db.run('UPDATE members SET left_at=2 WHERE conversation_id=? AND member_id=?', [room, viewer]);
  return { s, id, log, handlers, devices, withdraw, repo };
}

function pair(t: TestContext, restricted = false) {
  const a = pc(t, 'dev_a', restricted), b = pc(t, 'dev_b', restricted);
  // The same meeting, not two rooms that happen to have the same number.
  b.s.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', [a.s.chats.get(room)!.chatRef!, room]);
  const callId = a.log.start(room, { key: 'pc', name: 'not the person' });
  const hub = callHub(a.s)!;
  hub.setRole(callId, other, 'listening', 'person');
  // One snapshot; further changes will NOT sync to B.
  const table = TABLE.get('messages')!;
  const row = a.s.chats.messages(room, { limit: 50 }).find(m => callRecord(m)?.id === callId)!;
  const ctx = { s: b.s, first: false };
  table.write!(readRow(a.s, table, row.id, a.id)!, ctx, false);
  table.emit!(row.id, ctx, false);
  let queries = 0;
  b.devices.call = async (target, method, params) => {
    queries++;
    assert.equal(target, a.id);
    assert.equal(method, 'calls.presence');
    return a.handlers.get(method)!(params, b.id);
  };
  return { a, b, hub, callId, queries: () => queries, read: () => confirmedPresence(b.s, viewer) };
}

test('the holding PC confirms its person and AI, not their last synced picture', async t => {
  const { a, b, read, hub, callId } = pair(t);
  const [live] = await read();
  assert.equal(live?.conversationId, room);
  assert.equal(live.callId, callId);
  assert.deepEqual(live.people.filter(p => p.kind === 'person'), [{ id: 'user:1', name: 'Kim', kind: 'person' }]);
  assert.ok(live.people.some(p => p.id === other));
  hub.setRole(callId, other, 'out', 'person');
  assert.equal((await read())[0].people.some(p => p.id === other), false);
  b.devices.online = () => false;
  assert.deepEqual(await read(), []);
  b.devices.online = () => true;
  assert.equal((await read()).length, 1);
  a.log.end(callId);
  assert.deepEqual(await read(), [], 'the holder is online but the call is not');
});

test('a private meeting needs permission on both sides, also after a slow answer', async t => {
  const { b, read, queries } = pair(t, true);
  assert.equal((await read()).length, 1);
  const send = b.devices.call;
  b.devices.call = async (...args) => { const result = await send(...args); b.withdraw(); return result; };
  assert.deepEqual(await read(), []);
  assert.equal(queries(), 2);
  assert.deepEqual(await read(), []);
  assert.equal(queries(), 2, 'not even a query after withdrawal');
  const second = pair(t, true);
  second.a.withdraw();
  assert.deepEqual(await second.read(), [], 'withdrawal reached the holder first');
  assert.equal(second.queries(), 1);
});

test('no presence from an outdated peer, stopped lookup or a link removed during the read', async t => {
  const { a, b, read } = pair(t);
  const send = b.devices.call;
  b.devices.call = async () => { throw Error('method not available'); };
  assert.deepEqual(await read(), []);
  const stop = new AbortController();
  b.devices.call = async (...args) => { const result = await send(...args); stop.abort(); return result; };
  assert.deepEqual(await confirmedPresence(b.s, viewer, stop.signal), []);
  b.devices.call = async (...args) => { const result = await send(...args); b.repo.patch(a.id, { status: 'revoked', revokedAt: 12 }); return result; };
  assert.deepEqual(await read(), []);
});
