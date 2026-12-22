// Linked PCs and the meeting server (devices/rendezvous/service.ts against the real services/remote-relay
// on loopback): the server hands out the address it sees with the peer port and the PCs talk directly;
// only when no direct path answers does a tunnel carry the link; revoking cuts it; a lookup by code while the server is still
// connecting waits for it; off or not reachable, the lookup says so. (identity-sync P5: finding a device under the Company ID
// or a Personal ID, and the sealed pairing steps to it, need a registered company certificate – tested against the server in
// services/remote-relay and in test/unit/company; chains and per-device Remote IDs are gone.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MEETING_OFF, MEETING_UNREACHABLE } from '../../../src/runtime/remote/find.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { link, makePc, reset, startRelay, stopAll, until } from './rig.ts';

test('direct through the address the server saw: no tunnel when the peer port answers', async (t) => {
  reset();
  const relay = await startRelay();
  t.after(() => relay.close());
  const laptop = await makePc('Laptop', relay.url);
  const tower = await makePc('Tower', relay.url);
  t.after(() => stopAll([laptop, tower]));
  tower.port = 47999;
  tower.reachable = true;
  tower.address = 'http://10.99.0.2:47812'; // its stored LAN address is of another network
  link(laptop, tower);
  laptop.meeting.start();
  tower.meeting.start();
  await until(() => laptop.meeting.state().peersOnline, (n) => n === 1, 'tower online at the server');
  await laptop.mesh.connect(tower.identity.deviceId);
  assert.ok(laptop.dialed.includes('http://127.0.0.1:47999'), 'the address the server saw was dialed');
  assert.equal(relay.stats().tunnels, 0, 'no tunnel');
});

test('the media relay\'s login: a PC gets it checked; none at the server, or none for this PC, is an error', async (t) => {
  reset();
  let servers: unknown[] = [];
  const relay = await startRelay(0, { turn: async () => servers });
  t.after(() => relay.close());
  const laptop = await makePc('Laptop', relay.url);
  t.after(() => stopAll([laptop]));
  laptop.meeting.start();
  await until(() => laptop.meeting.state().status, (status) => status === 'connected', 'connected');
  await assert.rejects(laptop.meeting.mediaRelay(), /refused this \(forbidden\)/, 'a device of no company gets none');
  const client = (laptop.meeting as unknown as { relay: { turn(): Promise<object> } }).relay;
  client.turn = async () => ({ servers, ttl: 14_400 });
  await assert.rejects(laptop.meeting.mediaRelay(), /no media relay/);
  servers = [{ urls: ['turn:relay.test:3478?transport=udp', 'http://relay.test'], username: 'login', credential: 'word' }, { urls: ['stun:relay.test'] }];
  assert.deepEqual(await laptop.meeting.mediaRelay(), { servers: [{ urls: ['turn:relay.test:3478?transport=udp'], username: 'login', credential: 'word' }], ttl: 14_400 });
});

test('blocked direct addresses: the link runs through a tunnel; revoke cuts it', async (t) => {
  reset();
  const relay = await startRelay();
  t.after(() => relay.close());
  const laptop = await makePc('Laptop', relay.url);
  const tower = await makePc('Tower', relay.url);
  t.after(() => stopAll([laptop, tower]));
  link(laptop, tower);
  laptop.meeting.start();
  tower.meeting.start();
  await until(() => laptop.meeting.state().peersOnline, (n) => n === 1, 'tower online at the server');
  tower.mesh.register('echo', async (params) => params);
  assert.deepEqual(await laptop.mesh.call(tower.identity.deviceId, 'echo', { x: 1 }), { x: 1 });
  assert.equal(relay.stats().tunnels, 1, 'one tunnel carries it');
  await until(() => laptop.meeting.state().relayed.length, (n) => n === 1, 'relayed shown');
  laptop.mesh.revoke(tower.identity.deviceId);
  await until(() => relay.stats().tunnels, (n) => n === 0, 'the tunnel closes when unpinned');
});

test('a lookup while the server is still connecting waits for it; off or not reachable it says so', async (t) => {
  reset();
  const relay = await startRelay();
  t.after(() => relay.close());
  const tower = await makePc('Tower', relay.url);
  const laptop = await makePc('Laptop', relay.url);
  const away = await makePc('Away', 'ws://127.0.0.1:9'); // nothing listens there
  const off = await makePc('Off');
  t.after(() => stopAll([tower, laptop, away, off]));
  tower.meeting.start();
  await until(() => tower.meeting.state().status, (status) => status === 'connected', 'tower connected');
  laptop.meeting.start();
  assert.equal(laptop.meeting.state().status, 'connecting', 'asked right at the start');
  assert.deepEqual(await laptop.meeting.find('482913071', AbortSignal.timeout(5_000)), [], 'answered once the connection was up (nobody registered that code)');

  off.meeting.start();
  const unavailable = (text: string) => (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && error.message === text;
  await assert.rejects(off.meeting.find('482913071', AbortSignal.timeout(5_000)), unavailable(MEETING_OFF), 'no server set');
  away.meeting.start();
  const started = Date.now();
  await assert.rejects(away.meeting.find('482913071', AbortSignal.timeout(400)), unavailable(MEETING_UNREACHABLE), 'not up before the deadline');
  assert.ok(Date.now() - started < 3_000, 'it waits only until its signal ends');
});
