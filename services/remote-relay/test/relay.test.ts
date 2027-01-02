import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRelay, remoteIdOf } from '../src/relay.ts';
import { connect, device, settle, type Client } from './clients.ts';

test('registration needs a signature of the challenge; presence only between devices that pinned each other', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  t.after(() => relay.close());
  const impostor = await connect(relay.port, { badSig: true });
  assert.equal(await impostor.closed, 4000, 'a wrong signature ends the connection');

  const a = device();
  const b = device();
  const ca = await connect(relay.port, { me: a, peers: [b.fp] });
  assert.deepEqual((await ca.next('ready')).online, []);
  const cb = await connect(relay.port, { me: b, peers: [] }); // B has not pinned A (yet)
  assert.deepEqual((await cb.next('ready')).online, []);
  await settle();
  assert.equal(ca.frames.filter((frame) => frame.t === 'presence').length, 0, 'a one-sided pin shows no presence');
  ca.send({ t: 'open', ref: 1, to: b.fp });
  assert.equal((await ca.next('error')).code, 'direct_only');

  cb.send({ t: 'update', peers: [a.fp] });
  const seenByA = await ca.next('presence');
  const seenByB = await cb.next('presence');
  assert.equal(seenByA.fp, b.fp); assert.equal(seenByA.online, true); assert.equal(seenByA.box, b.box);
  assert.equal(seenByB.fp, a.fp); assert.equal(seenByB.online, true);

  cb.send({ t: 'update', peers: [] }); // B unpins (revoke)
  assert.equal((await ca.next('presence')).online, false);
  ca.ws.close(); cb.ws.close();
});

test('Remote ID lookup finds only devices that accept requests; legacy pairing is rejected; a disconnect ends presence', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  t.after(() => relay.close());
  assert.equal(remoteIdOf('a'.repeat(64)), '967872979', 'the same Remote ID as the desktop app');
  assert.equal(remoteIdOf('0123456789abcdef'.repeat(4)), '771762408');
  const target = device();
  const ct = await connect(relay.port, { me: target, findable: true });
  await ct.next('ready');
  const hidden = await connect(relay.port, { findable: false });
  await hidden.next('ready');
  const asker = await connect(relay.port);
  await asker.next('ready');

  asker.send({ t: 'find', ref: 1, id: remoteIdOf(target.fp) });
  const found = await asker.next('found');
  assert.deepEqual(found.entries, [{ pub: target.pub, box: target.box, boxSig: found.entries[0].boxSig }]);
  asker.send({ t: 'find', ref: 2, id: remoteIdOf(hidden.fp) });
  assert.deepEqual((await asker.next('found')).entries, [], 'a device that does not accept requests is not found');

  asker.send({ t: 'pair', ref: 7, to: target.fp, e: 'ZQ', c: 'Y2lwaGVy' });
  assert.equal((await asker.next('error')).code, 'direct_only');
  const x = device();
  const y = device();
  const cx = await connect(relay.port, { me: x, peers: [y.fp] });
  await cx.next('ready');
  const cy = await connect(relay.port, { me: y, peers: [x.fp] });
  assert.equal((await cy.next('ready')).online[0].fp, x.fp);
  cy.ws.close();
  assert.equal((await cx.next('presence', (frame) => frame.online === false)).fp, y.fp);
  for (const client of [ct, hidden, asker, cx]) client.ws.close();
});

test('limits: finds per minute, connections per address, a second registration of a key replaces the first', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1', limits: { findsPerMinute: 2, maxPerIp: 3 } });
  t.after(() => relay.close());
  const me = device();
  const first = await connect(relay.port, { me });
  await first.next('ready');
  for (const ref of [1, 2]) { first.send({ t: 'find', ref, id: '967872979' }); await first.next('found'); }
  first.send({ t: 'find', ref: 3, id: '967872979' });
  assert.equal((await first.next('error')).code, 'rate_limited');

  const second = await connect(relay.port, { me });
  await second.next('ready');
  assert.equal(await first.closed, 4009, 'the same key registering again replaces the old connection');
  const extra = [await connect(relay.port), await connect(relay.port)];
  await extra[1].next('ready');
  const over = await connect(relay.port);
  assert.equal(await over.closed, 1013, 'a fourth connection from one address is refused');
  for (const client of [second, ...extra]) client.ws.close();
});

test('presence carries the address the server sees with the peer port; a new port reaches the pinned peer', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  t.after(() => relay.close());
  const a = device();
  const b = device();
  const ca = await connect(relay.port, { me: a, peers: [b.fp], peerPort: 47812 });
  await ca.next('ready');
  const cb = await connect(relay.port, { me: b, peers: [a.fp] });
  const ready = await cb.next('ready');
  assert.deepEqual(ready.online[0].addrs, ['http://127.0.0.1:47812'], 'the server builds the address from the source it sees');
  const seen = await ca.next('presence');
  assert.equal(seen.addrs, undefined, 'a device without a peer port has no address to share');
  ca.send({ t: 'update', peers: [b.fp], port: 47900 });
  const moved = await cb.next('presence', (frame) => frame.fp === a.fp);
  assert.deepEqual(moved.addrs, ['http://127.0.0.1:47900']);
});

test('the beat: a registered device gets one with every ping and may echo it; one that only answers pings (an app from before) stays', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1', limits: { pingIntervalMs: 40, helloTimeoutMs: 5_000 } });
  t.after(() => relay.close());
  const echo = await connect(relay.port);
  await echo.next('ready');
  const quiet = await connect(relay.port);
  await quiet.next('ready');
  const unregistered = new WebSocket(`ws://127.0.0.1:${relay.port}/`);
  const early: string[] = [];
  unregistered.on('message', (raw) => early.push(String(raw)));
  t.after(() => unregistered.close());
  assert.deepEqual(await echo.next('beat'), { t: 'beat' });
  echo.ws.on('message', (raw) => { if (JSON.parse(String(raw)).t === 'beat') echo.send({ t: 'beat' }); });
  await quiet.next('beat');
  await settle(400); // ten rounds
  assert.equal([...echo.frames, ...quiet.frames].filter((frame) => frame.t === 'error').length, 0, 'the echo is taken without an answer');
  assert.equal(relay.stats().devices, 2, 'the device that never echoes is still registered – its pongs keep it');
  assert.deepEqual(early.map((text) => JSON.parse(text).t), ['challenge'], 'no beat before the hello');
  echo.ws.close(); quiet.ws.close();
});

test('a device that echoed beats and then froze goes offline for its peers, although its pongs still come (a proxy gives them)', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1', limits: { pingIntervalMs: 50 } });
  t.after(() => relay.close());
  const watcher = device(), sleeper = device();
  const echoing = (client: Client) => {
    const state = { on: true, missed: 0 };
    client.ws.on('message', (raw) => {
      if (JSON.parse(String(raw)).t !== 'beat') return;
      if (state.on) client.send({ t: 'beat' }); else state.missed += 1;
    });
    return state;
  };
  const a = await connect(relay.port, { me: watcher, peers: [sleeper.fp] });
  echoing(a);
  await a.next('ready');
  const b = await connect(relay.port, { me: sleeper, peers: [watcher.fp] });
  const beats = echoing(b);
  assert.equal((await a.next('presence')).online, true);
  await settle(400);
  assert.equal(relay.stats().devices, 2, 'both echo: both stay');

  let pongs = 0;
  b.ws.on('ping', () => { pongs += 1; }); // the ws client answers each one by itself, as the proxy does
  beats.on = false;
  const gone = await a.next('presence');
  assert.equal(gone.fp, sleeper.fp);
  assert.equal(gone.online, false);
  assert.equal(beats.missed, 4, 'one late echo ends nobody');
  assert.ok(pongs >= 4, 'its pongs came all along');
  await settle(300);
  assert.equal(a.ws.readyState, a.ws.OPEN, 'the one that echoes stays');
  assert.equal(relay.stats().silentEnded, 1);
});

test('mounted on another HTTP server (noServer): its upgrades register and meet; the address comes from the proxy header', async (t) => {
  const relay = await createRelay({ noServer: true, trustProxy: true, ipHeader: 'CF-Connecting-IP' });
  const host = createServer((_request, response) => response.end('host'));
  host.on('upgrade', (request, socket, head) => {
    if (request.url === '/meet') relay.handleUpgrade(request, socket, head); else socket.destroy();
  });
  await new Promise<void>((done) => host.listen(0, '127.0.0.1', done));
  t.after(async () => { await relay.close(); await new Promise((done) => host.close(done)); });
  const port = (host.address() as AddressInfo).port;
  assert.equal(relay.port, 0);
  const a = device();
  const b = device();
  const ca = await connect(port, { me: a, peers: [b.fp], peerPort: 47812, path: '/meet', headers: { 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '203.0.113.7, 104.16.0.1' } });
  await ca.next('ready');
  const cb = await connect(port, { me: b, peers: [a.fp], path: '/meet' });
  const ready = await cb.next('ready');
  assert.deepEqual(ready.online[0].addrs, ['http://203.0.113.7:47812'], 'the client address from the configured header, not the last X-Forwarded-For entry');
  assert.equal(relay.stats().devices, 2);
});
