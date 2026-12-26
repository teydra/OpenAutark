// What the links between PCs carry (devices/link-traffic.ts, 23.12.2026: a link between two PCs used up the meeting
// server's day in 24 minutes, and no line said with what). A real link over an in-memory pair: this side counts what it
// sends and gets over the tunnel under the kind of the call, an answer under its question's, and for every way its bytes
// and time; a tunnel link that ends and a day that ends each write one line with sizes only.
// Owns: these assertions. Never: opens sockets.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LinkTraffic, trafficKind } from '../../../src/runtime/devices/link-traffic.ts';
import { RpcPeer, type PeerHandler } from '../../../src/runtime/devices/rpc-peer.ts';
import { acceptSecure, connectSecure } from '../../../src/runtime/devices/channel.ts';
import { fingerprintOf, generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { socketPair } from './socket-pair.ts';

const DAY = Date.UTC(2026, 11, 23, 22, 0);

function recorder() {
  const lines: Array<{ text: string; data: Record<string, unknown> }> = [];
  const log = { info: (text: string, data?: unknown) => { lines.push({ text, data: data as Record<string, unknown> }); }, warn() {}, error() {}, debug() {} } as unknown as Logger;
  return { lines, log };
}

async function linked(way: 'direct' | 'rtc' | 'tunnel', handlers: (method: string) => PeerHandler | undefined, now: () => number) {
  const [left, right] = socketPair();
  const wire = { bytes: 0 };
  const counted = { ...left, send: (data: Uint8Array | string) => { if (typeof data !== 'string') wire.bytes += data.length; left.send(data); } };
  const signer = (id: string) => { const keys = generateEd25519(); return { deviceId: id, publicKey: rawPublic(keys.publicKey), sign: (data: Uint8Array) => signEd25519(keys.privateKey, data) }; };
  const a = signer('dev_a'), b = signer('dev_b');
  const [out, back] = await Promise.all([connectSecure(counted, a, fingerprintOf(b.publicKey)), acceptSecure(right, b, () => 'dev_a')]);
  const { lines, log } = recorder();
  const traffic = new LinkTraffic(log, now);
  const peer = new RpcPeer(out, handlers, traffic.link('dev_b', out, way));
  const other = new RpcPeer(back, handlers);
  return { peer, other, traffic, lines, wire };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 15));
/** Waits until `done()` (≤ 5 s): a frame is opened by WebCrypto, and a busy PC takes its time for it. */
async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 1_000 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(done(), `timed out waiting for ${what}`);
}

test('each call names its kind; a stored, a home and a data file are told apart', () => {
  assert.equal(trafficKind('feed.pull', { after: 3 }), 'records');
  assert.equal(trafficKind('feed.changed', {}), 'records');
  assert.equal(trafficKind('feed.changed', { runs: [] }), 'live');
  assert.equal(trafficKind('sync.file', { op: 'blob' }), 'stored');
  assert.equal(trafficKind('sync.file', { op: 'home' }), 'home');
  assert.equal(trafficKind('sync.file', { op: 'browser' }), 'browser');
  assert.equal(trafficKind('sync.file', { op: 'get' }), 'data');
  assert.equal(trafficKind('sync.folder', { op: 'piece' }), 'folders');
  assert.equal(trafficKind('tools.call', { name: 'x' }), 'tools');
  assert.equal(trafficKind('something.new', null), 'rest');
});

test('a tunnel counts both ways by kind, an answer under its question, and the end of the link says it once', async () => {
  let now = DAY;
  const { peer, other, traffic, lines, wire } = await linked('tunnel', () => async () => ({ data: 'x'.repeat(5_000) }), () => now);
  await peer.call('sync.file', { op: 'home', rel: 'a private name.txt' });
  await other.call('feed.pull', { after: 0 });
  await tick();
  const [row] = traffic.today();
  assert.equal(row!.deviceId, 'dev_b');
  assert.ok(row!.tunnel.home!.in > 5_000 && row!.tunnel.home!.out < 300, 'the file came in under home');
  assert.ok(row!.tunnel.records!.out > 5_000 && row!.tunnel.records!.in < 300, 'the page went out under records');
  assert.equal(row!.tunnel.home!.out + row!.tunnel.records!.out, wire.bytes, 'exactly what the wire carried');
  now += 60_000;
  peer.stop();
  await tick();
  assert.equal(lines.length, 1);
  assert.equal(lines[0]!.data.ms, 60_000);
  assert.deepEqual(lines[0]!.data.kinds, row!.tunnel);
  assert.ok(!JSON.stringify(lines).includes('private'), 'sizes only');
});

test('a direct link counts its time and bytes, no kinds, and writes no line when it ends', async () => {
  let now = DAY;
  const { peer, traffic, lines, wire } = await linked('direct', () => async () => ({ ok: true }), () => now);
  await peer.call('feed.pull', {});
  now += 30_000;
  const [row] = traffic.today();
  assert.deepEqual(row!.tunnel, {});
  assert.equal(row!.ways.direct!.ms, 30_000);
  assert.equal(row!.ways.direct!.out, wire.bytes);
  assert.deepEqual(Object.keys(row!.ways), ['direct']);
  now += 15_000;
  peer.stop();
  now += 60_000;
  assert.equal(traffic.today()[0]!.ways.direct!.ms, 45_000, 'a closed link counts no more time');
  assert.equal(lines.length, 0);
});

test('a link that never carried a call (it lost the race of two dials) counts nothing', async () => {
  const { peer, traffic, lines } = await linked('tunnel', () => async () => ({ ok: true }), () => DAY);
  peer.stop();
  assert.deepEqual(traffic.today(), []);
  assert.deepEqual(lines, []);
});

test('an answer that comes after its deadline is told apart: those bytes were sent for nothing', async () => {
  let answer: ((value: unknown) => void) | undefined;
  const { peer, traffic } = await linked('tunnel', () => () => new Promise((resolve) => { answer = resolve; }), () => DAY);
  await assert.rejects(peer.call('sync.file', { op: 'home' }, { timeoutMs: 20 }));
  await until(() => !!answer, 'the question to reach the other PC'); // on a busy PC later than its deadline
  answer!({ data: 'x'.repeat(2_000) });
  await until(() => !!traffic.today()[0]?.tunnel.late, 'the late answer');
  assert.ok(traffic.today()[0]!.tunnel.late!.in > 2_000);
});

test('a new day (UTC, as the server counts) writes the day before once and starts at nothing; the shutdown writes the running one', async () => {
  let now = DAY;
  const { peer, traffic, lines } = await linked('tunnel', () => async () => ({ ok: true }), () => now);
  await peer.call('feed.pull', {});
  await tick();
  now = Date.UTC(2026, 11, 24, 0, 1);
  assert.deepEqual(traffic.today(), [{ deviceId: 'dev_b', ways: { tunnel: { ms: 60_000, out: 0, in: 0 } }, tunnel: {} }], 'the link goes on: its minute of the new day');
  assert.equal(lines.length, 1);
  assert.equal(lines[0]!.data.day, '2026-12-23');
  assert.deepEqual([lines[0]!.data.linked, (lines[0]!.data.tunnel as { pcs: number }).pcs], [1, 1], 'how many of the linked PCs needed the tunnel');
  assert.ok((lines[0]!.data.tunnel as { bytes: number }).bytes > 0);
  assert.equal((lines[0]!.data.pcs as Array<{ ways: { tunnel: { ms: number } } }>)[0]!.ways.tunnel.ms, 2 * 3_600_000, 'its time up to midnight');
  await peer.call('feed.pull', {});
  await tick();
  traffic.flush();
  assert.equal(lines.length, 2);
  assert.equal(lines[1]!.data.day, '2026-12-24');
});
