// DEV2 transport ceiling and this-computer gate (owner 27.11.2026: the runtime answers only on this computer): which
// peers count as secure (loopback, tailnet peers that reached this PC's tailnet address) versus plain LAN http (also a
// LAN using 100.64/10), a phone's stream from 127.0.0.1 carrying secure: true, and any peer that is not this computer –
// LAN, tailnet or forwarded by a local proxy – answered 403 on every route and every upgrade, the launch token included.
// Remote peers are stood in for by replacing the server's request-facts step (the sockets are real, on loopback).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { isLoopback, isSecureTransport, isTailnetAddress } from '../../../src/runtime/http/security.ts';
import type { RequestInfo } from '../../../src/runtime/http/types.ts';
import { BLOB_ID, DEVICE_TOKEN, LAUNCH_TOKEN, fixture, nextMessage, openSocket, request } from './fixture.ts';

const LOOPBACK = ['127.0.0.1', '127.8.9.10', '::1', '::ffff:127.0.0.1'];
const TAILNET = ['100.64.0.1', '100.101.102.103', '100.127.255.254', '::ffff:100.100.1.1', 'fd7a:115c:a1e0::1', 'fd7a:115c:a1e0:ab12:4843:cd96:6258:b240', 'FD7A:115C:A1E0::53'];
const LAN = ['192.168.1.20', '10.0.0.5', '172.16.3.4', '169.254.10.1', '100.63.255.255', '100.128.0.1', 'fe80::1%eth0', 'fd7a:115c:a1e1::1', '8.8.8.8', ''];
/** This PC's own addresses: its tailnet IP and its LAN IP. */
const TAILNET_LOCAL = '100.100.1.1';
const LAN_LOCAL = '192.168.1.5';

test('secure transport: loopback, and tailnet peers on the tailnet interface; never LAN or public addresses', () => {
  for (const address of LOOPBACK) assert.ok(isSecureTransport(address, LAN_LOCAL) && isLoopback(address), address);
  for (const address of TAILNET) assert.ok(isSecureTransport(address, TAILNET_LOCAL) && isTailnetAddress(address) && !isLoopback(address), address);
  // A 100.64/10 peer that reached the LAN address (carrier-grade-NAT LAN, spoofing host) is plain LAN; no local address fails closed.
  for (const address of TAILNET) assert.ok(!isSecureTransport(address, LAN_LOCAL) && !isSecureTransport(address), address);
  for (const address of LAN) assert.ok(!isSecureTransport(address, TAILNET_LOCAL) && !isTailnetAddress(address), address);
});

type Fixture = ReturnType<typeof fixture>;

/** Makes every request look like it came from `remote` (proxy-free, like a direct TCP peer) and arrived on `local`. */
function asRemote(f: Fixture, remote: string, local = isTailnetAddress(remote) ? TAILNET_LOCAL : LAN_LOCAL): void {
  const server = f.server as unknown as { requestFacts(req: IncomingMessage): (RequestInfo & { local: string }) | undefined };
  const original = server.requestFacts.bind(server);
  server.requestFacts = (req) => {
    const info = original(req);
    return info && { ...info, remote, local, loopback: isLoopback(remote) };
  };
}

test('a peer that is not this computer – LAN, tailnet, or forwarded by a local proxy – gets 403 on every route and upgrade', async () => {
  for (const remote of ['192.168.1.20', '100.101.102.103', 'fd7a:115c:a1e0::9']) {
    const f = fixture();
    try {
      const { port } = await f.server.listen();
      asRemote(f, remote);
      for (const path of [`/files/${BLOB_ID}?token=${DEVICE_TOKEN}`, '/sandbox/app?m=x&i=0&e=1&t=y', '/turn/silero_vad.onnx', '/.well-known/workforce', '/ws']) {
        assert.equal((await request(port, { path })).status, 403, `${remote} ${path}`);
      }
      const rpc = await request(port, { method: 'POST', path: '/rpc', headers: { 'content-type': 'application/json', authorization: `Bearer ${LAUNCH_TOKEN}` }, body: JSON.stringify({ id: 1, method: 'system.info' }) });
      assert.equal(rpc.status, 403, remote);
      await assert.rejects(openSocket(`ws://127.0.0.1:${port}/ws`), /status 403/, remote);
      await assert.rejects(openSocket(`ws://127.0.0.1:${port}/peer`), /status 403/, remote);
      assert.equal(f.rpc.attached.length, 0);
    } finally {
      await f.close();
    }
  }
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    assert.equal((await request(port, { path: `/files/${BLOB_ID}`, headers: { 'x-forwarded-for': '100.64.0.9', authorization: `Bearer ${DEVICE_TOKEN}` } })).status, 403, 'forwarded');
  } finally {
    await f.close();
  }
});

test("a phone's stream (from 127.0.0.1) carries secure: true in its device scope", async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    const ws = await openSocket(`ws://127.0.0.1:${port}/ws`);
    ws.send(JSON.stringify({ protocol: 1, token: DEVICE_TOKEN, client: 'pwa' }));
    ws.send(JSON.stringify({ id: 1, method: 'session.info' }));
    assert.deepEqual(await nextMessage(ws), { id: 1, result: { method: 'session.info', scope: 'device' } });
    assert.deepEqual(f.rpc.attached[0].scope, { kind: 'device', deviceId: 'dev_phone0000001', capabilities: ['todo'], secure: true });
    ws.close();
  } finally {
    await f.close();
  }
});
