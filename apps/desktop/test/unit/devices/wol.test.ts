import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import { broadcastTargets, lanHosts, magicPacket, macsOf, normalMac, ownMacs, RESEND_MS, sendMagic, wakeOnLan, wakeOwn, WOL_PORTS, type WolSocket } from '../../../src/runtime/devices/wol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

function mockSocket() {
  const sent: { packet: Buffer; port: number; host: string }[] = [];
  let closed = 0;
  const socket: WolSocket = { send: async (packet, port, host) => { sent.push({ packet, port, host }); }, close: () => { closed++; } };
  return { sent, closed: () => closed, open: async () => socket };
}

const ifaces = {
  Ethernet: [{ address: '192.168.1.10', netmask: '255.255.255.0', family: 'IPv4', mac: 'A4-BB-6D-01-02-03', internal: false, cidr: null }],
  'vEthernet (WSL)': [{ address: '172.20.0.1', netmask: '255.255.240.0', family: 'IPv4', mac: '00:15:5d:00:00:01', internal: false, cidr: null }],
  Loopback: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: null }],
} as never;

test('magic packet: 6 × 0xFF then the MAC 16 times, 102 bytes', () => {
  const packet = magicPacket('a4:bb:6d:01:02:03');
  assert.equal(packet.length, 102);
  assert.deepEqual([...packet.subarray(0, 6)], [255, 255, 255, 255, 255, 255]);
  for (let i = 0; i < 16; i++) assert.equal(packet.subarray(6 + i * 6, 12 + i * 6).toString('hex'), 'a4bb6d010203');
  assert.throws(() => magicPacket('nope'));
});

test('MACs: normalised, zero and multicast refused; own MACs skip virtual and internal cards', () => {
  assert.equal(normalMac('A4-BB-6D-01-02-03'), 'a4:bb:6d:01:02:03');
  assert.equal(normalMac('a4bb6d010203'), 'a4:bb:6d:01:02:03');
  assert.equal(normalMac('00:00:00:00:00:00'), undefined);
  assert.equal(normalMac('01:00:5e:00:00:01'), undefined);
  assert.equal(normalMac('a4:bb-6d:01:02:03'), undefined);
  assert.deepEqual(ownMacs(ifaces), ['a4:bb:6d:01:02:03']);
  assert.deepEqual(broadcastTargets(ifaces), ['255.255.255.255', '192.168.1.255', '172.20.15.255']);
  assert.deepEqual(lanHosts(['192.168.1.20:47812', 'wss://relay.example', '8.8.8.8:1', '10.0.0.5']), ['192.168.1.20', '10.0.0.5']);
});

test('sendMagic sends each packet to every target and port, then closes the socket', async () => {
  const mock = mockSocket();
  const count = await sendMagic(['a4:bb:6d:01:02:03', 'bad'], ['255.255.255.255', '192.168.1.255'], mock.open);
  assert.equal(count, 2 * WOL_PORTS.length);
  assert.deepEqual(mock.sent.map((one) => `${one.host}:${one.port}`), ['255.255.255.255:9', '255.255.255.255:7', '192.168.1.255:9', '192.168.1.255:7']);
  assert.equal(mock.sent[0]!.packet.length, 102);
  assert.equal(mock.closed(), 1);
  assert.equal(await sendMagic([], ['255.255.255.255'], mock.open), 0);
});

test('wakeOnLan: learned MACs only, once per RESEND_MS unless forced', async () => {
  const mock = mockSocket(), owner = {};
  const record = { id: 'pc-2', caps: { macs: ['A4:BB:6D:01:02:03'] }, addresses: ['192.168.1.20:47812'] } as never;
  assert.equal(await wakeOnLan(owner, record, { now: 1000, open: mock.open, interfaces: ifaces }), true);
  assert.ok(mock.sent.some((one) => one.host === '192.168.1.20'));
  const before = mock.sent.length;
  assert.equal(await wakeOnLan(owner, record, { now: 2000, open: mock.open, interfaces: ifaces }), false);
  assert.equal(mock.sent.length, before);
  assert.equal(await wakeOnLan(owner, record, { now: 2000, force: true, open: mock.open, interfaces: ifaces }), true);
  assert.equal(await wakeOnLan(owner, record, { now: 2000 + RESEND_MS, open: mock.open, interfaces: ifaces }), true);
  assert.equal(await wakeOnLan(owner, { id: 'pc-3', caps: {}, addresses: [] } as never, { now: 0, open: mock.open }), false);
  assert.deepEqual(macsOf({ caps: { macs: ['x', 'A4:BB:6D:01:02:03'] } } as never), ['a4:bb:6d:01:02:03']);
});

test('wakeOwn asks the helper first and says what went out: only a packet, or its helper took the start', async (t) => {
  const packets: string[] = [];
  t.mock.method(dgram, 'createSocket', () => Object.assign(new EventEmitter(), { // no real packet leaves this PC
    bind: (_port: number, ready: () => void) => queueMicrotask(ready), setBroadcast: () => undefined, close: () => undefined,
    send: (_packet: Buffer, _port: number, host: string, done: () => void) => { packets.push(host); done(); },
  }) as unknown as dgram.Socket);
  const own = { kind: 'pc', status: 'offline', publicKey: 'test' };
  const tower = { ...own, id: 'pc-4', caps: { macs: ['A4:BB:6D:01:02:03'] }, addresses: ['192.168.1.20:47812'] } as never;
  const unknownCard = { ...own, id: 'pc-5', caps: {}, addresses: [] } as never;
  const refused = async () => { throw new Error('nobody waits there'); };
  assert.deepEqual(await wakeOwn({}, tower, 1000, async () => undefined), { packet: false, helper: true });
  assert.equal(packets.length, 0, 'its helper took the start: that PC is on, a packet would do nothing');
  const answered = async () => { throw new WorkforceError('unavailable', 'it did not accept the start', { details: { answered: true } }); };
  await assert.rejects(wakeOwn({}, tower, 1000, answered), /did not accept/, 'on as well, with a reason of its own');
  assert.equal(packets.length, 0);
  assert.deepEqual(await wakeOwn({}, tower, 1000, refused), { packet: true, helper: false }, 'only a packet into the network');
  assert.ok(packets.includes('192.168.1.20'));
  assert.deepEqual(await wakeOwn({}, unknownCard, 1000, async () => undefined), { packet: false, helper: true });
  await assert.rejects(wakeOwn({}, unknownCard, 1000, refused), /nobody waits there/, 'nothing went out: its reason');
});
