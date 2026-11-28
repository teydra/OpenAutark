// MP1: the runtime HTTP server's linked-PC routes (/.well-known/workforce, POST /peer/pair, the /peer upgrade) serve
// same-host runtimes and tests only (owner 27.11.2026: the runtime answers only on this computer; other PCs dial the
// dedicated peer listener, http/peer-server.ts, which follows settings.devices.peer) – whatever devices.peer says, a LAN
// or tailnet peer and a request a local proxy (`tailscale serve`) forwards from 127.0.0.1 are refused. Remote peers are
// stood in for by replacing the server's request-facts step (the sockets are real, on loopback).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { isLoopback } from '../../../src/runtime/http/security.ts';
import type { RequestInfo } from '../../../src/runtime/http/types.ts';
import { fixture, openSocket, request } from './fixture.ts';

type Fixture = ReturnType<typeof fixture>;

/** Every request looks like it came from `remote` and arrived on `local`. */
function asRemote(f: Fixture, remote: string, local: string): void {
  const server = f.server as unknown as { requestFacts(req: IncomingMessage): (RequestInfo & { local: string }) | undefined };
  const original = server.requestFacts.bind(server);
  server.requestFacts = (req) => {
    const info = original(req);
    return info && { ...info, remote, local, loopback: isLoopback(remote) };
  };
}

async function peerRoutes(port: number, headers: Record<string, string> = {}): Promise<number[]> {
  const known = await request(port, { path: '/.well-known/workforce', headers });
  const pair = await request(port, { method: 'POST', path: '/peer/pair', headers: { ...headers, 'content-type': 'application/json' }, body: '{"kind":"link"}' });
  const upgrade = await openSocket(`ws://127.0.0.1:${port}/peer`, headers).then((ws) => { ws.close(); return 101; }, (error: Error) => Number(/status (\d+)/.exec(error.message)?.[1] ?? 0));
  return [known.status, pair.status, upgrade];
}

test('linked-PC routes on the runtime server answer this computer: loopback yes, LAN and tailnet peers never', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    assert.deepEqual(await peerRoutes(port), [200, 200, 101], 'loopback: same-host runtimes and tests');
    for (const [remote, local] of [['192.168.1.20', '192.168.1.5'], ['100.64.0.2', '100.100.1.1']]) {
      asRemote(f, remote, local);
      assert.deepEqual(await peerRoutes(port), [403, 403, 403], remote);
    }
    assert.equal(f.pairCalls.length, 1, 'refused requests never reach pairing');
    assert.equal(f.accepted.length, 1, 'refused upgrades never reach the mesh');
  } finally {
    await f.close();
  }
});

test('a request a local proxy forwards from 127.0.0.1 is not this computer', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    const proxied: Array<Record<string, string>> = [{ 'x-forwarded-for': '100.64.0.9' }, { 'tailscale-user-login': 'someone@example.com' }, { forwarded: 'for=100.64.0.9' }];
    for (const headers of proxied) {
      assert.deepEqual(await peerRoutes(port, headers), [403, 403, 403], Object.keys(headers)[0]);
    }
    assert.equal(f.pairCalls.length, 0);
    assert.equal(f.accepted.length, 0);
  } finally {
    await f.close();
  }
});
