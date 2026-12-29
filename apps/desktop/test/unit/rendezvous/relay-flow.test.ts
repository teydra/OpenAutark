// Direct-only end to end, with the real local introduction server. No STUN traffic.
import { PhoneBridge } from '../../../src/runtime/devices/rendezvous/phone.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { connectSecure } from '../../../src/runtime/devices/channel.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { silentLog } from '../devices/fakes.ts';
import WebSocket from 'ws';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MEETING_OFF, MEETING_UNREACHABLE } from '../../../src/runtime/remote/find.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { link, makePc, reset, startRelay, stopAll, until } from './rig.ts';

test('two pinned PCs: failed TCP, direct WebRTC RPC, no server data, then revoke', async (t) => {
  reset();
  const relay = await startRelay();
  t.after(() => relay.close());
  const frames: string[] = [];
  const controls: Record<string, unknown>[] = [];
  const socket = (url: string) => {
    const ws = new WebSocket(url);
    const send = ws.send.bind(ws);
    ws.send = ((data: string) => {
      const frame = JSON.parse(data);
      frames.push(frame.t);
      if (frame.t === 'intro') controls.push(frame);
      send(data);
    }) as WebSocket['send'];
    return ws;
  };
  const options = { stun: () => [], socket };
  const laptop = await makePc('Laptop', relay.url, options);
  const tower = await makePc('Tower', relay.url, options);
  t.after(() => stopAll([laptop, tower]));
  link(laptop, tower);
  tower.mesh.register('echo', async (params) => params);
  laptop.meeting.start();
  tower.meeting.start();
  await until(() => laptop.meeting.state().peersOnline, (n) => n === 1, 'presence');
  const value = { x: 'private rpc'.repeat(5000) };
  assert.deepEqual(await laptop.mesh.call(tower.identity.deviceId, 'echo', value), value);
  assert.equal(laptop.mesh.list().find(({ id }) => id === tower.identity.deviceId)?.via, 'rtc');
  assert.deepEqual(laptop.meeting.state().relayed, []);
  assert.ok(frames.includes('intro'));
  for (const frame of controls) assert.deepEqual(Object.keys(frame).sort(), frame.op === 'offer' ? ['op', 'ref', 'sdp', 't', 'to'] : ['op', 'ref', 'sdp', 't']);
  assert.ok(frames.every((t) => ['hello', 'intro', 'update'].includes(t)), frames.join(','));
  laptop.mesh.revoke(tower.identity.deviceId);
  await until(() => tower.mesh.online(laptop.identity.deviceId), (online) => !online, 'direct link closed');
});

test('blocked TCP with RTC off: no fallback', async (t) => {
  reset();
  const relay = await startRelay();
  t.after(() => relay.close());
  const laptop = await makePc('Laptop', relay.url, { stun: () => undefined });
  const tower = await makePc('Tower', relay.url, { stun: () => undefined });
  t.after(() => stopAll([laptop, tower]));
  link(laptop, tower);
  laptop.meeting.start();
  tower.meeting.start();
  await until(() => laptop.meeting.state().peersOnline, (n) => n === 1, 'presence');
  await assert.rejects(laptop.mesh.connect(tower.identity.deviceId));
  assert.equal(laptop.mesh.online(tower.identity.deviceId), false);
  assert.deepEqual(laptop.meeting.state().relayed, []);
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

test('pinned phone wire: ordered autark channel, hello, then encrypted multi-piece RPC', { timeout: 25_000 }, async (t) => {
  reset();
  const relay = await startRelay();
  t.after(() => relay.close());
  const mobile = await makePc('Phone');
  const phone = mobile.identity;
  let bridge: PhoneBridge;
  const pc = await makePc('Desktop', relay.url, {
    stun: () => [],
    phones: { acceptDirect: (socket, only) => bridge.acceptDirect(socket, only), closeAll: () => bridge.closeAll() },
  });
  const record = {
    id: phone.deviceId, name: 'Phone', kind: 'phone', role: 'client', self: false,
    fingerprint: phone.fingerprint, publicKey: phone.publicKey.toString('base64url'), addresses: [], caps: {}, status: 'offline',
  } as const;
  new DevicesRepo(pc.db).upsert({ ...record, addresses: [] });
  bridge = new PhoneBridge({
    identity: pc.identity, log: silentLog, phone: (fp) => fp === phone.fingerprint ? { ...record, addresses: [] } : undefined,
    links: { add: (channel) => { channel.onMessage((data) => { void channel.send(data); }); return true; } },
  });
  const client = new RelayClient({
    identity: phone, stun: () => [], log: silentLog,
    events: { changed() {}, presence() {}, incoming: (s) => s.close(), pair: async () => ({}) },
  });
  t.after(() => { client.stop(); return stopAll([pc, mobile]); });
  client.setPeers([{ fp: pc.identity.fingerprint, pub: pc.identity.publicKey.toString('base64url') }], false);
  pc.meeting.start();
  client.configure(relay.url);
  await until(() => client.online(pc.identity.fingerprint), Boolean, 'PC introduced');
  const socket = await client.open(pc.identity.fingerprint);
  const channel = await connectSecure(socket, phone, pc.identity.fingerprint);
  socket.trusted();
  const reply = new Promise((resolve) => channel.onMessage(resolve));
  const call = { id: 1, method: 'test.echo', params: { x: 'x'.repeat(50_000) } };
  await channel.send(call);
  assert.deepEqual(await reply, call);
  channel.close();
});
