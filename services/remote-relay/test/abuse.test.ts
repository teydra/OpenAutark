import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { offer } from './sdp.ts';
import { createRelay, remoteIdOf } from '../src/relay.ts';
import { sourceOf } from '../src/limits.ts';
import { connect, device, settle, type Client } from './clients.ts';

test('client sources: IPv4 as is, IPv6 per /64', () => {
  assert.equal(sourceOf('203.0.113.7'), '203.0.113.7');
  assert.equal(sourceOf('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(sourceOf('2001:db8:0:12:aaaa::1'), '2001:db8:0:12::/64');
  assert.equal(sourceOf('2001:DB8::12:0:0:1'), '2001:db8:0:0::/64');
  assert.equal(sourceOf('2001:db8:0:12:ffff:1:2:3%eth0'), '2001:db8:0:12::/64');
  assert.equal(sourceOf('::1'), '0:0:0:0::/64');
});

test('fresh keys from one source: registrations, lookups and request messages stay limited; one tag per source', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1', limits: { findsPerMinute: 3, pairsPerMinute: 3, registrationsPerMinute: 6, maxPerIp: 20 } });
  t.after(() => relay.close());
  const target = device();
  const ct = await connect(relay.port, { me: target, findable: true });
  await ct.next('ready');
  const open: Client[] = [ct];
  t.after(() => { for (const client of open) client.ws.close(); });

  const results: string[] = [];
  const tags = new Set<string>();
  for (let index = 0; index < 4; index++) { // every asker a new key – as a flood would do it
    const asker = await connect(relay.port);
    open.push(asker);
    await asker.next('ready');
    asker.send({ t: 'find', ref: 1, id: remoteIdOf(target.fp) });
    results.push(await Promise.race([asker.next('found').then(() => 'found'), asker.next('error').then((frame) => frame.code)]));
    asker.send(offer(target.fp, 2));
    const outcome = await Promise.race([ct.next('intro').then((frame) => { tags.add(frame.src); ct.send({ t: 'intro', ref: frame.ref, op: 'no' }); return 'delivered'; }), asker.next('error', (frame) => frame.ref === 2).then((frame) => frame.code)]);
    results.push(outcome);
  }
  assert.deepEqual(results, ['found', 'delivered', 'found', 'delivered', 'found', 'delivered', 'rate_limited', 'rate_limited'], 'per-key limits alone would have let all four through');
  assert.equal(tags.size, 1, 'requests from one source carry one tag');
  assert.match([...tags][0], /^[0-9a-f]{16}$/);
  for (const plain of [Buffer.from('127.0.0.1'), createHash('sha256').update('127.0.0.1').digest()]) assert.notEqual([...tags][0], plain.toString('hex').slice(0, 16), 'the tag is not the address, nor a hash anybody could look up');

  const extra = await connect(relay.port); // the 6th registration from this source in a minute
  open.push(extra);
  await extra.next('ready');
  const refused = await connect(relay.port);
  assert.equal((await refused.next('error')).code, 'rate_limited');
  assert.equal(await refused.closed, 1013, 'the 7th is refused');
});

test('a connection over the limit that sends a broken frame while it closes leaves the process running (B-072, mounted in TeleCoding)', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1', limits: { maxPerIp: 1 } });
  t.after(() => relay.close());
  const first = await connect(relay.port);
  t.after(() => first.ws.close());
  await first.next('ready');
  // the second socket from this address is 'busy'; right behind its upgrade it sends a frame with the reserved opcode 3
  const { connect: tcp } = await import('node:net');
  const socket = tcp(relay.port, '127.0.0.1');
  t.after(() => socket.destroy());
  await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
  socket.on('error', () => undefined);
  socket.write(Buffer.concat([
    Buffer.from('GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n'),
    Buffer.from([0x83, 0x80, 1, 2, 3, 4]),
  ]));
  await settle(300);
  const health = await fetch(`http://127.0.0.1:${relay.port}/healthz`);
  assert.equal(health.status, 200, 'the server still answers – an unhandled socket error would have ended this process');
});

test('one home fits with the limits as they come: three PCs with three companies each and three phones (5.1.9)', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  t.after(() => relay.close());
  for (let n = 1; n <= 18; n++) {
    const client = await connect(relay.port);
    t.after(() => client.ws.close());
    await client.next('ready');
  }
});
