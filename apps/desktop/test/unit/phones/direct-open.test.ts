// direct.open from the phone app's call on its tunnel to the straight link (rpc/handlers/direct.ts with the real door of
// http/door.ts, the real RPC server, phone links and handshake; the tunnel is an in-memory socket pair, the straight way a
// real socket on 127.0.0.1): who may ask, what a refusal says, whose key counts, and what the question costs on the tunnel.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { connectSecure, wrapWs, type SocketLike } from '../../../src/runtime/devices/channel.ts';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { createPhoneNets } from '../../../src/runtime/devices/phone-nets.ts';
import { phoneScope } from '../../../src/runtime/devices/phones/index.ts';
import { setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { Door } from '../../../src/runtime/http/door.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { fakeHost, memoryDb, silentLog } from '../devices/fakes.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { openSocket } from '../http/fixture.ts';
import { memoryConnection } from '../rpc/memory-connection.ts';
import { PHONE_ID, PhoneEnd, link, pairedPhone, pc, until } from './rig.ts';

const NETS = { nets: ['127.0.0.0/8'] };
type Opened = { addresses: string[]; forMs?: number };

/** Phone A's runtime: the rig's, with a list of networks and its door. */
async function phoneA(t: TestContext) {
  let door: Door;
  const a = await pc({ door: () => door });
  const nets = createPhoneNets(() => nets.take([{ name: 'wlan0', kind: 'wifi', addresses: ['127.0.0.1/8'] }]));
  let held = 0;
  door = new Door({
    phones: a.bridge, pairing: { wellKnown: () => null, handle: async () => ({}) }, nets: () => nets, log: () => silentLog,
    keepAwake: () => { held++; let mine = true; return () => { if (mine) held--; mine = false; }; },
  });
  t.after(async () => { await door.stop(); a.stop(); await until(() => held === 0, 'awake to be given back'); });
  return { ...a, door };
}

const straight = async (address: string, handset: DeviceIdentity, expects: string): Promise<PhoneEnd> =>
  new PhoneEnd(await connectSecure(wrapWs(await openSocket(`${address.replace('http', 'ws')}/peer/phone`)), handset, expects));

test('a phone on its tunnel asks, dials and calls over the straight link, also after the port closed', async (t) => {
  const a = await phoneA(t), handset = await pairedPhone(a);
  const tunnel = await link(a, handset);
  const who = await tunnel.call('test.who');
  const { addresses, forMs } = await tunnel.call('direct.open', NETS) as Opened;
  assert.equal(addresses.length, 1);
  assert.ok(forMs! > 0 && forMs! <= 20_000);
  const own = await straight(addresses[0]!, handset, a.identity.fingerprint);
  await until(() => a.links.direct(PHONE_ID), 'the straight link');
  await assert.rejects(straight(addresses[0]!, handset, a.identity.fingerprint), 'the port is closed');
  assert.deepEqual(await own.call('test.who'), who, 'the same phone on both ways');
  assert.deepEqual(await own.call('direct.open', NETS), { addresses: [] }, 'it has its own way already');
});

test('the key is the one of the channel: another phone cannot ask for it, nor use what it asked for', async (t) => {
  const a = await phoneA(t), handset = await pairedPhone(a);
  const other = await DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name: 'Other' });
  a.repo.upsert({ id: 'dev_phone0000000002', name: 'Other', kind: 'phone', role: 'client', fingerprint: other.fingerprint, publicKey: b64url(other.publicKey), addresses: [], caps: {}, status: 'online', self: false, pairedAt: 1 });
  const [mine, theirs] = socketPair();
  const [channel] = await Promise.all([connectSecure(mine, other, a.identity.fingerprint), a.bridge.accept(theirs, a.repo.get('dev_phone0000000002')!)]);
  const asks = new PhoneEnd(channel);
  await assert.rejects(asks.call('direct.open', { ...NETS, key: b64url(handset.publicKey) }), (error: { code?: string }) => error.code === 'bad_request');
  const { addresses } = await asks.call('direct.open', NETS) as Opened;
  await assert.rejects(straight(addresses[0]!, handset, a.identity.fingerprint));
  assert.ok(await (await straight(addresses[0]!, other, a.identity.fingerprint)).call('test.who'));
});

test('whoever is no phone on a tunnel gets an empty list: a PC, the window, a phone on its own way', async (t) => {
  const a = await phoneA(t), handset = await pairedPhone(a);
  const phone = phoneScope({ db: a.db, numbers: () => undefined }, PHONE_ID)!;
  const scopes: ClientScope[] = [{ kind: 'owner', person: true }, phone];
  for (const scope of scopes) {
    const { server, client } = memoryConnection();
    a.rpc.attach(server, scope);
    const answer = new Promise((resolve) => { client.onFrame((data) => { if ((data as { id?: number }).id === 1) resolve(data); }); });
    client.send({ id: 1, method: 'direct.open', params: NETS });
    assert.deepEqual(await answer, { id: 1, result: { addresses: [] } }, scope.kind);
    client.close();
  }
  assert.deepEqual(await (await link(a, handset, {}, { direct: true })).call('direct.open', NETS), { addresses: [] });
});

test('a device that was removed from the company opens no door', async (t) => {
  const a = await phoneA(t), handset = await pairedPhone(a);
  const key = b64url(a.identity.publicKey);
  a.repo.upsert({ id: a.identity.deviceId, name: 'Phone A', kind: 'pc', role: 'home', fingerprint: a.identity.fingerprint, publicKey: key, addresses: [], caps: {}, status: 'online', self: true });
  const tunnel = await link(a, handset);
  setRemovedHere(a.db, { key, at: 1, by: 'another device' }, 1);
  assert.deepEqual(await tunnel.call('direct.open', NETS), { addresses: [] });
});

test('networks that cannot be read, or too many, are a bad_request', async (t) => {
  const a = await phoneA(t), tunnel = await link(a, await pairedPhone(a));
  for (const params of [undefined, {}, { nets: 'wifi' }, { nets: ['192.168.1.0'] }, { nets: ['192.168.1.0/33'] }, { nets: ['host.example/24'] }, { nets: [7] }, { nets: Array(17).fill('10.0.0.0/24') }]) {
    await assert.rejects(tunnel.call('direct.open', params), (error: { code?: string }) => error.code === 'bad_request', JSON.stringify(params));
  }
  assert.deepEqual(await tunnel.call('direct.open', { nets: [] }), { addresses: [] });
});

test('handshake, question and answer stay far below the 64 KiB of the small tunnel', async (t) => {
  const a = await phoneA(t), handset = await pairedPhone(a);
  const [mine, theirs] = socketPair();
  const bytes = { up: 0, down: 0 };
  const size = (data: string | Uint8Array): number => (typeof data === 'string' ? Buffer.byteLength(data) : data.length);
  const counted = (socket: SocketLike, way: keyof typeof bytes): SocketLike => ({ ...socket, send: (data) => { bytes[way] += size(data as never); socket.send(data); } });
  const [channel] = await Promise.all([connectSecure(counted(mine, 'up'), handset, a.identity.fingerprint), a.bridge.accept(counted(theirs, 'down'), a.repo.get(PHONE_ID)!)]);
  const handshake = { ...bytes };
  // the longest question and answer there are: as many networks as fit
  const { addresses } = await new PhoneEnd(channel).call('direct.open', { nets: [...NETS.nets, ...Array(15).fill('255.255.255.255/32')] }) as Opened;
  assert.equal(addresses.length, 1);
  t.diagnostic(`bytes on the tunnel: handshake ${handshake.up} up, ${handshake.down} down; with question and answer ${bytes.up} up, ${bytes.down} down`);
  assert.ok(bytes.up + bytes.down < 4 * 1024, `${bytes.up + bytes.down} bytes`);
});
