// This PC's public IPv4 address as a STUN server sees it (src/runtime/http/outside-address.ts), and its place among the
// addresses of the peer listener (http/peer-server.ts): it is there for the PC whose port forward a person set by hand, on a
// router that opens none itself. The STUN server is the test's own, over UDP on loopback, and says what each case gives it.
// Owns: these assertions and that server. Never: a question to a real STUN server.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import type os from 'node:os';
import { Bus } from '../../../src/runtime/bus.ts';
import { ATTR, METHOD, addressBytes, build, parse, writeAddress } from '../../../src/runtime/calls/relay/stun.ts';
import { rtcStun } from '../../../src/runtime/devices/rendezvous/rtc.ts';
import { OutsideAddress } from '../../../src/runtime/http/outside-address.ts';
import { PeerServer, type PeerMode, type PeerServerDeps } from '../../../src/runtime/http/peer-server.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';
import { MemoryLogger } from '../fakes.ts';

const PUBLIC = '203.0.113.7';
const answerTo = (id: Buffer, ip: string) => build('success', METHOD.binding, id, [[ATTR.mapped, writeAddress(addressBytes(ip), 40_000, id)]]);

/** A STUN server on loopback; `says` gives its packets for the question with this id. */
async function stunServer(t: TestContext, says: (id: Buffer) => Buffer[]) {
  const socket = createSocket('udp4');
  let asked = 0;
  socket.on('message', (data, from) => {
    const question = parse(data);
    if (question?.kind !== 'request' || question.method !== METHOD.binding) return;
    asked++;
    for (const packet of says(question.id)) socket.send(packet, from.port, from.address);
  });
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', () => resolve()));
  t.after(() => socket.close());
  return { url: `stun:127.0.0.1:${socket.address().port}`, asked: () => asked };
}

const outsideOf = (stun: readonly string[] | undefined, meeting = 'wss://relay.test', log = new MemoryLogger()) => new OutsideAddress({ log: () => log, stun: () => stun, meeting: () => meeting });

test('the address a STUN server saw is this PC\'s from outside, with the listener\'s own port; the log names no address', async (t) => {
  const log = new MemoryLogger();
  const server = await stunServer(t, (id) => [answerTo(id, PUBLIC)]);
  const outside = outsideOf([server.url], undefined, log);
  const mapped = await outside.map(47_812);
  assert.deepEqual([mapped?.url, mapped?.via], [`http://${PUBLIC}:47812`, 'stun'], 'the port is the listener\'s, not the one the question left from');
  await outside.map(47_812);
  assert.equal(log.entries.length, 1, 'said once, not at every question');
  assert.equal(JSON.stringify(log.entries).includes(PUBLIC), false);
});

test('only an address the whole internet can reach counts', async (t) => {
  let ip = '';
  const server = await stunServer(t, (id) => [answerTo(id, ip)]);
  for (ip of ['192.168.1.4', '10.0.0.1', '172.16.0.9', '100.64.3.3', '127.0.0.1', '169.254.1.1', '0.0.0.0']) assert.equal(await outsideOf([server.url]).map(47_812), undefined, ip);
  ip = PUBLIC;
  assert.equal((await outsideOf([server.url]).map(47_812))?.url, `http://${PUBLIC}:47812`, 'control');
});

test('only the answer to its own question counts, and without one there is no address', async (t) => {
  const mixed = await stunServer(t, (id) => [Buffer.from('nonsense'), answerTo(randomBytes(12), '198.51.100.9'), answerTo(id, PUBLIC)]);
  assert.equal((await outsideOf([mixed.url]).map(47_812))?.url, `http://${PUBLIC}:47812`);
  const wrong = await stunServer(t, () => [answerTo(randomBytes(12), PUBLIC)]);
  const silent = await stunServer(t, () => []);
  assert.deepEqual(await Promise.all([wrong, silent].map((server) => outsideOf([server.url]).map(47_812))), [undefined, undefined]);
  assert.ok(silent.asked() > 1, 'asked again within the question, because UDP loses packets');
});

test('it asks the STUN servers of the settings and nobody else', async (t) => {
  const server = await stunServer(t, (id) => [answerTo(id, PUBLIC)]);
  const devices = { ...defaultSettings().devices, stun: [server.url] };
  assert.ok(await outsideOf(rtcStun(devices)).map(47_812), 'control: this one answers');
  assert.ok(await outsideOf(['stun:127.0.0.1:0', 'stun:127.0.0.1:99999', server.url]).map(47_812), 'an entry with a port that is none is passed over');
  const before = server.asked();
  assert.equal(await outsideOf(rtcStun({ ...devices, rtc: false })).map(47_812), undefined, 'WebRTC off');
  assert.equal(await outsideOf(rtcStun({ ...devices, stun: [] })).map(47_812), undefined, 'no STUN server');
  assert.equal(await outsideOf([server.url], 'ws://127.0.0.1:8787').map(47_812), undefined, 'the one on the meeting server\'s host');
  assert.equal(server.asked(), before, 'none of these asked');
});

const nic = (address: string) => ({ address, family: 'IPv4', internal: false, netmask: '255.255.0.0', mac: '00:00:00:00:00:00', cidr: null }) as unknown as os.NetworkInterfaceInfo;

/** The peer listener of a PC with a linked PC, on loopback, as on a home network (192.168.1.20). */
function listener(t: TestContext, options: { mode?: PeerMode; portmap?: PeerServerDeps['portmap']; outside: PeerServerDeps['outside'] }) {
  const lists: string[][] = [];
  const server = new PeerServer({
    pairing: { wellKnown: () => ({ app: 'workforce', protocol: 1, deviceId: 'dev_self00000001', name: 'Desk', fingerprint: 'ff' }), handle: async () => ({ ok: true }) },
    mesh: { accept: async () => 'dev_peer00000001' },
    log: () => new MemoryLogger(), bus: new Bus((error) => { throw error; }),
    config: () => ({ mode: options.mode ?? 'lan', port: 0 }), linked: () => true, hosts: () => ['127.0.0.1'],
    interfaces: () => ({ wifi: [nic('192.168.1.20')], ts: [nic('100.64.0.5')] }),
    remember: { get: () => undefined, set: () => undefined }, fallbackAddresses: () => [],
    ...(options.portmap ? { portmap: options.portmap } : {}), outside: options.outside,
  });
  server.onChange((state) => lists.push(state.addresses));
  t.after(() => server.close());
  return { server, lists };
}
async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(done(), what);
}

test('a PC whose router opens no port names the address of a forward set by hand, after its own, and the new one after a network change', async (t) => {
  let ip = PUBLIC;
  const stun = await stunServer(t, (id) => [answerTo(id, ip)]);
  const { server, lists } = listener(t, { portmap: { map: async () => undefined }, outside: outsideOf([stun.url]) });
  await server.start();
  const port = server.port()!;
  await until(() => server.addresses().includes(`http://${PUBLIC}:${port}`), 'the address of the forward');
  assert.equal(server.addresses().at(-1), `http://${PUBLIC}:${port}`, 'last: the ways at home come first');
  assert.ok(server.addresses().includes(`http://192.168.1.20:${port}`));
  assert.ok(lists.some((list) => list.at(-1) === `http://${PUBLIC}:${port}`), 'the linked PCs hear it');
  ip = '198.51.100.9';
  await server.refresh();
  await until(() => server.addresses().at(-1) === `http://198.51.100.9:${port}`, 'the address of the other network');
  assert.equal(server.addresses().includes(`http://${PUBLIC}:${port}`), false);
});

test('nobody is asked while the router gives the address, nor in the Tailscale mode; the listener waits for no answer', async (t) => {
  const stun = await stunServer(t, (id) => [answerTo(id, PUBLIC)]);
  const router = listener(t, { portmap: { map: async (port) => ({ url: `http://198.51.100.9:${port}`, via: 'upnp', lease: 3600, remove: async () => undefined }) }, outside: outsideOf([stun.url]) });
  await router.server.start();
  await until(() => router.server.addresses()[0] === `http://198.51.100.9:${router.server.port()}`, 'the router\'s address');
  const tailnet = listener(t, { mode: 'tailscale', outside: outsideOf([stun.url]) });
  await tailnet.server.start();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(stun.asked(), 0);
  assert.equal([...router.server.addresses(), ...tailnet.server.addresses()].some((address) => address.includes(PUBLIC)), false);

  const never = listener(t, { outside: { map: () => new Promise(() => undefined) } });
  await never.server.start();
  assert.ok(never.server.addresses().includes(`http://192.168.1.20:${never.server.port()}`));
});
