// 11.12.2026 (device test, 0.3.52 on Windows): a fresh Autark with nothing linked opened its peer listener on 0.0.0.0 and the
// LAN hello on UDP 47813 because it accepts requests (settings.devices.findable) – Windows asked about the firewall on the
// first start. Now accepting requests alone opens nothing other devices could reach: the peer listener opens for a link,
// this PC's own request (hold) or the linking window (holdFor – the person looks at this PC's codes), and the LAN hello
// answers only while that listener is open. Requests from another network come through the meeting server.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PeerServer, type PeerServerDeps } from '../../../src/runtime/http/peer-server.ts';
import { World } from '../company/rig.ts';
import { silentLog } from './fakes.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function listener(linked = false) {
  const deps: PeerServerDeps = {
    pairing: { wellKnown: () => ({ app: 'workforce', protocol: 2, deviceId: 'dev_self00000001', name: 'Desk', fingerprint: 'ff' }), handle: async () => ({ ok: true }) },
    mesh: { accept: async () => 'dev_peer00000001' } as unknown as PeerServerDeps['mesh'],
    log: () => silentLog,
    config: () => ({ mode: 'lan', port: 0 }),
    linked: () => linked,
    hosts: () => ['127.0.0.1'],
  };
  return new PeerServer(deps);
}

test('nothing linked, no request of mine: the peer listener stays closed (no socket for the firewall to ask about)', async () => {
  const server = listener();
  await server.start();
  assert.equal(server.state().status, 'closed');
  assert.equal(server.port(), undefined);
  await server.close();
});

test('the linking window opens the listener without a link, a second look starts its time again, its end closes it', async () => {
  const server = listener();
  await server.start();
  server.holdFor(150);
  await server.update();
  assert.equal(server.state().status, 'open', 'the person looks at the codes: a PC on this network may ask here');
  assert.ok(server.port());
  await wait(90);
  server.holdFor(150); // looked again
  await wait(90);
  await server.update();
  assert.equal(server.state().status, 'open', 'the second look keeps it open past the first window');
  await wait(120);
  await server.update();
  assert.equal(server.state().status, 'closed', 'the window ended and nothing is linked');
  await server.close();
});

test('a linked PC keeps listening from the start; the window ending changes nothing', async () => {
  const server = listener(true);
  await server.start();
  assert.equal(server.state().status, 'open');
  server.holdFor(20);
  await wait(60);
  await server.update();
  assert.equal(server.state().status, 'open');
  await server.close();
});

test('the LAN hello answers only while the peer listener is open; looking at the codes opens the window only while findable', async () => {
  const world = new World();
  let open = false;
  let windows = 0;
  const desk = await world.add('Desk', 'http://10.0.0.2:47812', { lanOpen: () => open, linkingWindow: () => { windows++; } });
  const hello = () => desk.hello; // read fresh (strictEqual narrows a property it checked)
  desk.remote.refresh();
  assert.equal(hello(), undefined, 'findable, but the listener is closed: no UDP answer either');
  desk.remote.codesShown();
  assert.equal(windows, 1, 'Settings › Devices shows the codes: the linking window opens');
  open = true; // the listener opened (its change calls refresh, devices/connect.ts)
  desk.remote.refresh();
  assert.equal(hello()?.()?.deviceId, desk.identity.deviceId, 'now this network finds it');
  desk.findable = false;
  desk.remote.refresh();
  desk.remote.codesShown();
  assert.equal(windows, 1, 'requests off: looking opens nothing');
  assert.equal(hello(), undefined);
});
