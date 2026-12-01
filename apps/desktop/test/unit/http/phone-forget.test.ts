// End-to-end RPC order on the PC: real token store, bus, dispatcher and /ws adapter.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bus } from '../../../src/runtime/bus.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { HttpServer } from '../../../src/runtime/http/server.ts';
import { PushService } from '../../../src/runtime/pwa/push.ts';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import { register as registerPhoneUse } from '../../../src/runtime/rpc/handlers/phone-use.ts';
import { RpcServer } from '../../../src/runtime/rpc/server.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { ManualClock, memoryDb, silentLog } from '../devices/fakes.ts';
import { closeCode, LAUNCH_TOKEN, nextMessage, openSocket, request as httpRequest } from './fixture.ts';

test('phone.forget acknowledges a committed revocation before /ws closes with 4403, including the iPhone POST path', { timeout: 10_000 }, async () => {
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
  // A probe to see if a request dispatched after revocation, not a request rejected by its own auth checks.
  let probes = 0;
  table.add('events.subscribe', () => { probes++; return { ok: true }; }, 'any');
  const rpc = new RpcServer({ services: () => services, extras: () => ({ pwa }) as unknown as RpcExtras, table });
  const server = new HttpServer({
    services: () => services, rpc, pwa, launchToken: LAUNCH_TOKEN, bind: () => ({ host: '127.0.0.1', port: 0 }),
    staticDir: import.meta.dirname, log: silentLog,
    mcp: { handle: async () => ({ status: 501 }) },
    pairing: { wellKnown: () => undefined, handle: async () => undefined },
    mesh: { accept: async () => undefined },
  });
  const pair = (id: string, byte: number) => pwa.pairPhone({ id, name: id, publicKey: Buffer.alloc(32, byte).toString('base64url') });
  const forgot = pair('dev_phone0000001', 1);
  const kept = pair('dev_phone0000002', 2);
  try {
    const { port } = await server.listen();
    const url = `ws://127.0.0.1:${port}/ws`;
    const hello = (token: string) => JSON.stringify({ token, client: 'pwa' });
    const request = (id: number, method: string) => JSON.stringify({ id, method });
    const ready = async (token: string) => {
      const ws = await openSocket(url);
      const ack = nextMessage(ws);
      ws.send(hello(token));
      ws.send(request(1, 'events.subscribe'));
      assert.deepEqual(await ack, { id: 1, result: { ok: true } });
      return ws;
    };
    const phone = await ready(forgot.token);
    const sibling = await ready(forgot.token);
    const other = await ready(kept.token);
    let revokedAtPublication = false;
    bus.on('device.upserted', (row) => {
      if (row.id === forgot.deviceId && row.status === 'revoked') revokedAtPublication = pwa.revoked(forgot.token) && !pwa.authenticate(forgot.token);
    });

    const confirmation = nextMessage(phone);
    const closed = closeCode(phone);
    const siblingClosed = closeCode(sibling);
    phone.send(request(2, 'phone.forget'));
    phone.send(request(3, 'events.subscribe')); // Already queued on the same connection: must not dispatch.
    assert.deepEqual(await confirmation, { id: 2, result: { ok: true } });
    assert.equal(await closed, 4403);
    assert.equal(await siblingClosed, 4403);
    assert.equal(probes, 3);
    assert.equal(revokedAtPublication, true);

    const reconnect = await openSocket(url);
    const refused = closeCode(reconnect);
    reconnect.send(hello(forgot.token));
    assert.equal(await refused, 4403);

    const stillLive = nextMessage(other);
    other.send(request(4, 'events.subscribe'));
    assert.deepEqual(await stillLive, { id: 4, result: { ok: true } });
    const removed = closeCode(other);
    const removing = pwa.revoke(kept.deviceId); // Remove on the PC: no reply belongs on this phone's socket.
    assert.equal(pwa.authenticate(kept.token), undefined);
    assert.equal(await removed, 4403);
    await removing;

    // The iPhone shell uses POST /rpc. Its one-shot RPC connection is also detached by the bus.
    const hosted = pair('dev_phone0000003', 3);
    const headers = { authorization: `Bearer ${hosted.token}`, 'content-type': 'application/json', 'x-workforce-protocol': '1' };
    const callHosted = () => httpRequest(port, { method: 'POST', path: '/rpc', headers, body: request(5, 'phone.forget') });
    const http = await callHosted();
    assert.equal(http.status, 200);
    assert.deepEqual(http.json(), { id: 5, result: { ok: true } });
    assert.equal((await callHosted()).status, 403);
  } finally {
    await server.close();
    rpc.close();
    db.close();
  }
});

