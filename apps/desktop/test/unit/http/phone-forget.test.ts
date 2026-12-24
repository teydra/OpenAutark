// phone.forget answers before the revocation closes the phone's connection (main e9807285, carried into identity-sync P8:
// a phone holds no token – devices/phones attaches one RPC connection per phone with the scope its row gives). The answer
// goes out at once (rpc/server.ts replyNow), then the RPC server drops every connection of that phone (device.upserted
// revoked); a call queued behind it on the same connection is not dispatched; another phone stays. A member's phone on a CEO's
// PC (a person scope) goes the same way (23.12.2026: it was refused, and the phone stayed in the company's list).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bus } from '../../../src/runtime/bus.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { PushService } from '../../../src/runtime/pwa/push.ts';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import type { RpcConnection } from '../../../src/runtime/rpc/connection.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import { register as registerPhoneUse } from '../../../src/runtime/rpc/handlers/phone-use.ts';
import { RpcServer } from '../../../src/runtime/rpc/server.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { ManualClock, memoryDb, silentLog } from '../devices/fakes.ts';

/** A phone's connection as the link gives it to the RPC server: frames out are recorded, close is seen. */
function phoneConnection() {
  const sent: unknown[] = [];
  let receive: (data: unknown) => void = () => {};
  const closers: Array<() => void> = [];
  let closed = false;
  const connection: RpcConnection = {
    send: (frame) => { if (!closed) sent.push(frame); },
    close: () => { if (closed) return; closed = true; for (const fn of closers) fn(); },
    onMessage: (listener) => { receive = listener; },
    onClose: (listener) => { closers.push(listener); },
  };
  return { connection, sent, call: (id: number, method: string) => receive({ id, method }), closed: () => closed };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

type Scope = Parameters<RpcServer['attach']>[1];
const WHOSE: Array<[string, (deviceId: string) => Scope]> = [
  ['the PC\'s own user', (deviceId) => ({ kind: 'device', deviceId, secure: true })],
  ['a member', (deviceId) => ({ kind: 'person', personId: 'per_ana', deviceId, secure: true, role: 'member' })],
];
for (const [whose, scope] of WHOSE) test(`phone.forget answers the phone of ${whose} before its connections close; a call queued behind it never runs; another phone stays`, async () => {
  const db = memoryDb();
  const clock = new ManualClock();
  const bus = new Bus((error) => { throw error; });
  const settings = { get: () => ({ pwa: { bind: 'localhost' } }) } as unknown as RuntimeServices['settings'];
  const services = { db, clock, bus, settings, log: silentLog } as unknown as RuntimeServices;
  const push = new PushService({ db, clock, log: silentLog, vapid: async () => { throw new Error('test has no push key'); } });
  const pwa = new PwaService({
    db, clock, bus, settings, push, log: silentLog, port: () => 0, qr: async () => '',
    interfaces: () => ({}), serveStatus: async () => undefined,
  });
  const table = new HandlerTable();
  registerPhoneUse(table);
  let probes = 0; // a call dispatched after the revocation would count here
  table.add('events.subscribe', { agent: 'open', person: 'member', params: { type: 'object', properties: {} } }, () => { probes++; return { ok: true }; });
  const rpc = new RpcServer({ services: () => services, extras: () => ({ pwa }) as unknown as RpcExtras, table });
  const pair = (id: string, byte: number) => pwa.pairPhone({ id, name: id, publicKey: Buffer.alloc(32, byte).toString('base64url') });
  const forgot = pair('dev_phone0000001', 1);
  const kept = pair('dev_phone0000002', 2);
  try {
    const phone = phoneConnection();
    const sibling = phoneConnection(); // the same phone on a second way (tunnel and direct)
    const other = phoneConnection();
    rpc.attach(phone.connection, scope(forgot.deviceId));
    rpc.attach(sibling.connection, scope(forgot.deviceId));
    rpc.attach(other.connection, scope(kept.deviceId));
    phone.call(1, 'phone.forget');
    phone.call(2, 'events.subscribe'); // already queued on the same connection: must not dispatch
    await settle();
    await settle();
    assert.deepEqual(phone.sent.find((frame) => (frame as { id?: number }).id === 1), { id: 1, result: { ok: true } }, 'the answer reached the phone');
    assert.equal(phone.closed(), true, 'then its connection closed');
    assert.equal(sibling.closed(), true, 'and every other way of that phone');
    assert.equal(probes, 0, 'the queued call never ran');
    assert.equal(other.closed(), false, 'another phone stays');
    other.call(3, 'events.subscribe');
    await settle();
    assert.deepEqual(other.sent.find((frame) => (frame as { id?: number }).id === 3), { id: 3, result: { ok: true } });
  } finally {
    rpc.close();
    db.close();
  }
});
