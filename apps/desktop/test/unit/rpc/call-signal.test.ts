import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { rpcFixture, s1Table, settle, TestClient } from './s1-helpers.ts';

const desktop: ClientScope = { kind: 'owner', person: true, desktop: true };
const phone: ClientScope = { kind: 'device', deviceId: 'dev_phone', secure: true };
const denied: Record<string, ClientScope> = {
  'RPC launch token': { kind: 'owner' },
  'person bearer token': { kind: 'owner', person: true },
  'Electron main': { kind: 'owner', main: true, person: true },
  'agent CLI': { kind: 'owner', agentId: 'ag_other' },
  'employee phone': { kind: 'person', personId: 'per_x', deviceId: 'dev_phone', secure: true },
  'plain transport': { kind: 'device', deviceId: 'dev_phone' },
  'desktop key as device': { kind: 'device', deviceId: 'pc', secure: true },
};
const payload = { conversationId: 'ch_room', callId: 'call_used', from: 'dev_remote/device:pc', data: { op: 'hello' } } as const;

function setup(t: { after(fn: () => void): void }) {
  const table = s1Table();
  calls(table);
  const h = rpcFixture({ table });
  t.after(h.cleanup);
  // This is a live employee connection: allow its ordinary subscriptions, not media signaling.
  Object.assign(h.services, { people: { caller: () => ({ id: 'per_x' }) } });
  new DevicesRepo(h.db).upsert({ id: 'dev_self', name: 'Local PC', kind: 'pc', role: 'home', fingerprint: 'fp_self', addresses: [], caps: {}, status: 'online', self: true });
  const connect = (scope: ClientScope) => new TestClient(h.server, scope);
  return { ...h, connect };
}

test('calls.signal reaches only subscribed exact local desktop or paired device; routing target stays private', async (t) => {
  const { bus, connect } = setup(t);
  const win = connect(desktop);
  const mobile = connect(phone);
  const other = connect({ ...phone, deviceId: 'dev_other' });
  const idle = connect(phone);
  const rejected = Object.entries(denied).map(([label, scope]) => [label, connect(scope)] as const);
  await Promise.all([win, mobile, other, ...rejected.map(([, client]) => client)].map((client) => client.call('events.subscribe', { topics: ['system'] })));

  bus.emit('calls.signal', { ...payload, to: 'dev_self/device:pc' });
  const phonePayload = { ...payload, from: 'dev_other/device:pc' };
  bus.emit('calls.signal', { ...phonePayload, to: 'dev_self/device:dev_phone' });
  bus.emit('calls.signal', { ...payload, to: 'dev_remote/device:dev_phone' });
  bus.emit('calls.signal', { ...payload, to: 'dev_remote/device:pc' });
  bus.emit('calls.signal', { ...payload, to: 'dev_self/device:dev_phone_extra' });
  bus.emit('calls.signal', payload as typeof payload & { to: string }); // malformed legacy event: no recipient
  await settle();

  assert.deepEqual(win.events('calls.signal'), [{ event: 'calls.signal', data: payload }]);
  assert.deepEqual(mobile.events('calls.signal'), [{ event: 'calls.signal', data: phonePayload }]);
  for (const [label, client] of [...rejected, ['other paired phone', other] as const, ['not subscribed', idle] as const]) {
    assert.deepEqual(client.events('calls.signal'), [], label);
  }
});

test('only authenticated media endpoint scopes can call peers or signal', async (t) => {
  const { connect } = setup(t);
  const { conversationId, callId } = payload;
  const place = { conversationId, callId };
  const signal = { ...place, to: payload.from, data: payload.data };
  for (const [label, scope] of Object.entries(denied)) {
    const client = connect(scope);
    assert.equal((await client.request('calls.peers', place)).error?.code, 'forbidden', label);
    assert.equal((await client.request('calls.signal', signal)).error?.code, 'forbidden', label);
    assert.equal((await client.request('calls.pcRelay')).error?.code, 'forbidden', label);
  }
  for (const [scope, key] of [[desktop, 'pc'], [phone, phone.deviceId]] as const) {
    const client = connect(scope);
    // The scope passes; this runtime has no call log, so all three fail closed instead of letting the row decide (Vera S1 follow-up).
    assert.equal((await client.request('calls.peers', place)).error?.code, 'unavailable', key);
    assert.equal((await client.request('calls.signal', signal)).error?.code, 'unavailable', key);
    assert.equal((await client.request('calls.pcRelay')).error?.code, 'unavailable', key);
  }
});
