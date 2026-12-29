// The guards of every WebRTC way of this PC (rendezvous/rtc.ts) – since 02.12.2026 PC ↔ PC only (pc-rtc.ts); the phones
// link by address or tunnel. Moved here from the phone way's test when that way went; the network side now runs against
// two PcRtc ends with real werift ICE/DTLS/SCTP on this PC's own addresses. Noah's conditions (16.11.2026), each checked:
// candidates that would aim this PC's checks at loopback, 0/8, link-local, multicast, broadcast or ports below 1024 are
// dropped; werift pinned exactly with exactly the settings' STUN list (never Google behind an empty list); the settings'
// STUN server is the one werift asks; a stranger's datagrams at the ICE sockets never end a way (onlyFromPairs); werift's
// SCTP throw is caught (guardSctp); without either guard there is no offer (fail-closed).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { RTCPeerConnection } from 'werift';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { acceptSecure, connectSecure, type SecureChannel, type SocketLike } from '../../../src/runtime/devices/channel.ts';
import { PcRtc } from '../../../src/runtime/devices/rendezvous/pc-rtc.ts';
import { allowedAddress, allowedCandidate, guardSctp, onlyFromPairs, patientChecks, peerConfig, rtcStun } from '../../../src/runtime/devices/rendezvous/rtc.ts';
import { createPhoneNets, usePhoneNets } from '../../../src/runtime/devices/phone-nets.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';
import { validateSettings } from '../../../src/runtime/settings/validate.ts';
import { introduce } from './introduce.ts';
import { fakeHost, memoryDb, silentLog } from '../../unit/devices/fakes.ts';

const identity = (name: string) => DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name });
const ownAddresses = Object.values(os.networkInterfaces()).flat().map((each) => each!.address.replace(/%.*$/, ''));
const textOf = (value: unknown) => JSON.stringify(value);

test('a check goes on for as long as a try lasts, at the moment the way asks for it: after the offer is made, before it is set', async () => {
  const pc = new RTCPeerConnection(peerConfig([]));
  pc.createDataChannel('x');
  await pc.createOffer();
  const ice = pc.iceTransports[0]!.connection as unknown as { checkRequestOptions(pair: unknown): { retransmissions: number; onRequestSent?: unknown } };
  const pair = { protocol: { type: 'stun' }, localCandidate: { transport: 'udp' }, remoteCandidate: { transport: 'udp' }, retransmissionsSent: 0 };
  assert.equal(ice.checkRequestOptions(pair).retransmissions, 4, 'werift: 1.5 s');
  patientChecks(pc);
  assert.equal(ice.checkRequestOptions(pair).retransmissions, 8);
  assert.equal(typeof ice.checkRequestOptions(pair).onRequestSent, 'function', 'the rest stays');
  await pc.close();
});

/** Two PCs with a standing direct way: their channels over the data channel and the dialer's offer. */
async function standingWay() {
  const [a, b] = await Promise.all([identity('Desk'), identity('Laptop')]);
  let accepted: Promise<SecureChannel> | undefined;
  const bEnd = new PcRtc({ log: silentLog, stun: () => [] });
  const sig = introduce(bEnd, a.fingerprint, (socket, fp) => (accepted = acceptSecure(socket, b, (pub) => (fp === a.fingerprint && Buffer.compare(pub, a.publicKey) === 0 ? a.deviceId : undefined)).then((channel) => { (socket as { trusted?: () => void }).trusted?.(); return channel; })));
  const aEnd = new PcRtc({ log: silentLog, stun: () => [] });
  const socket: SocketLike = await aEnd.dial(sig.open);
  const channelA = await connectSecure(socket, a, b.fingerprint);
  (socket as { trusted?: () => void }).trusted?.();
  const channelB = await accepted!;
  return { channelA, channelB, offer: String(sig.offers[0]?.sdp ?? '') };
}

test('candidates that never get a packet: loopback, 0/8, link-local and the metadata address, multicast, broadcast, ports below 1024; private LAN, 100.64/10 and public pass', () => {
  const line = (address: string, port: number, type = 'host') => `candidate:1 1 udp 2122260223 ${address} ${port} typ ${type}`;
  const refused = [['127.0.0.1', 50000], ['127.8.9.10', 50000], ['0.0.0.0', 50000], ['0.1.2.3', 50000], ['169.254.169.254', 50000], ['169.254.1.1', 50000],
    ['224.0.0.251', 50000], ['239.255.255.250', 50000], ['255.255.255.255', 50000], ['240.0.0.1', 50000], ['::1', 50000], ['::', 50000],
    ['::ffff:127.0.0.1', 50000], ['fe80::1', 50000], ['ff02::1', 50000], ['64:ff9b::7f00:1', 50000], ['10.0.0.5', 80], ['192.168.1.2', 1023], ['192.168.1.2', 0]] as const;
  for (const [address, port] of refused) assert.equal(allowedCandidate(line(address, port)), undefined, `${address} ${port}`);
  for (const [address, port] of [['10.0.0.5', 50000], ['172.16.4.4', 1024], ['192.168.1.2', 65535], ['100.64.1.1', 41641], ['100.127.255.1', 50000], ['fd7a:115c:a1e0::1', 50000], ['2001:db8::7', 50000], ['203.0.113.7', 50000]] as const) {
    assert.equal(allowedCandidate(line(address, port, 'srflx')), 'srflx', `${address} ${port}`);
  }
  assert.equal(allowedCandidate(line('5b9c1f2e-1d2a-4f6b-9c1e-0a1b2c3d4e5f.local', 50000)), 'host', 'an mDNS name passes; what it resolves to meets the pair filter');
  assert.equal(allowedCandidate('candidate:1 1 tcp 2122260223 10.0.0.5 50000 typ host tcptype passive'), undefined, 'UDP only');
  assert.equal(allowedCandidate(line('evil.example.com', 50000)), undefined, 'no DNS names');
  const config = peerConfig([]);
  assert.equal(config.iceFilterCandidatePair({ remoteCandidate: { host: '169.254.169.254', port: 50000 } }), false, 'pair filter: a resolved name on link-local');
  assert.equal(config.iceFilterCandidatePair({ remoteCandidate: { host: '10.0.0.5', port: 50000 } }), true);
  assert.equal(config.iceFilterStunResponse(undefined, ['127.0.0.1', 50000]), false, 'no answer to a check from loopback (no peer-reflexive pair)');
  assert.equal(allowedAddress('10.0.0.5', 50000), true);
});

test('werift is pinned exactly and runs with exactly the settings\' STUN list – [] stays empty, never Google (werift\'s own default would be); settings: Cloudflare by default, off, checked', async () => {
  const root = path.resolve(import.meta.dirname, '../../..');
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  assert.match(pkg.dependencies.werift, /^\d+\.\d+\.\d+$/, 'an exact version, no range');
  assert.equal(lock.packages['node_modules/werift'].version, pkg.dependencies.werift);

  const config = peerConfig([]);
  assert.deepEqual([config.iceServers, config.iceUseDefaultStunServer, config.iceUseTcp], [[], false, false]);
  assert.deepEqual(peerConfig(['stun:stun.cloudflare.com:3478']).iceServers, [{ urls: ['stun:stun.cloudflare.com:3478'] }]);
  const servers = async (options: object) => {
    const peer = new RTCPeerConnection(options);
    peer.createDataChannel('x');
    await peer.createOffer(); // no gathering, no packet
    const list = (peer.iceTransports[0] as unknown as { connection: { stunServers: unknown } }).connection.stunServers;
    await peer.close();
    return list;
  };
  assert.deepEqual(await servers(peerConfig([])), [], 'ours: no STUN server at all');
  assert.deepEqual(await servers({}), [['stun.l.google.com', 19302]], 'werift\'s defaults would ask Google – the test would see it');
  assert.deepEqual(await servers({ iceServers: [] }), [['stun.l.google.com', 19302]], 'even behind an empty list');

  const settings = defaultSettings({ locale: 'en-US', timezone: 'UTC' });
  assert.deepEqual(rtcStun(settings.devices), ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'], 'two firms, so that one that is down takes nothing away');
  const written = structuredClone(settings);
  written.devices.stun = ['stun:stun.cloudflare.com:3478'];
  validateSettings(written);
  assert.equal(written.devices.stun.length, 2, 'the default of an older version, written out in the file, becomes today\'s');
  assert.deepEqual(rtcStun({ ...settings.devices, stun: [] }), [], 'empty stays empty');
  assert.equal(rtcStun({ ...settings.devices, rtc: false }), undefined, 'off');
  for (const stun of [['stun:[2606:4700:4700::1111]:3478'], [], ['stun:stun.example.org']]) validateSettings({ ...settings, devices: { ...settings.devices, stun } });
  for (const stun of [['turn:relay.example.org:3478'], ['https://example.org'], ['stun:a', 'stun:b', 'stun:c', 'stun:d', 'stun:e'], 'stun:x' as never]) {
    assert.throws(() => validateSettings({ ...settings, devices: { ...settings.devices, stun } }), /devices\.stun/, textOf(stun));
  }
  assert.throws(() => validateSettings({ ...settings, devices: { ...settings.devices, rtc: 'yes' as never } }), /devices\.rtc/);
});

/** A STUN server on this PC's network (RFC 5389 Binding): it answers every request with the public address 203.0.113.7:40000. */
async function stunServer() {
  const host = ownAddresses.find((address) => net.isIPv4(address) && !address.startsWith('127.'))!;
  const socket = dgram.createSocket('udp4');
  let asked = 0;
  socket.on('message', (request, from) => {
    if (request.length < 20 || request.readUInt16BE(0) !== 0x0001) return;
    asked++;
    const mapped = Buffer.alloc(12);
    mapped.writeUInt16BE(0x0020, 0); // XOR-MAPPED-ADDRESS
    mapped.writeUInt16BE(8, 2);
    mapped[5] = 0x01;
    mapped.writeUInt16BE(40000 ^ 0x2112, 6);
    mapped.writeUInt32BE((((203 << 24) | (0 << 16) | (113 << 8) | 7) ^ 0x2112a442) >>> 0, 8);
    const header = Buffer.alloc(20);
    header.writeUInt16BE(0x0101, 0);
    header.writeUInt16BE(mapped.length, 2);
    request.copy(header, 4, 4, 20);
    socket.send(Buffer.concat([header, mapped]), from.port, from.address);
  });
  await new Promise<void>((resolve) => socket.bind(0, host, resolve));
  return { url: `stun:${host}:${socket.address().port}`, asked: () => asked, close: () => socket.close() };
}

test("inside a phone the app's list tells werift the addresses it cannot see there; on a PC nothing is added", (t) => {
  t.after(() => usePhoneNets(undefined));
  const pc = peerConfig([]);
  assert.ok(!('iceAdditionalHostAddresses' in pc));
  const nets = createPhoneNets(() => undefined);
  usePhoneNets(nets);
  assert.deepEqual(Object.keys(peerConfig([])), Object.keys(pc), 'no list yet');
  nets.take([{ name: 'wlan0', kind: 'wifi', addresses: ['10.20.30.40/24', '2001:db8::20/64', 'fe80::1/64'] }, { name: 'x0', kind: 'other', addresses: ['169.254.3.4/16', '127.0.0.9/8'] }]);
  const { iceAdditionalHostAddresses } = peerConfig([]) as { iceAdditionalHostAddresses?: string[] };
  assert.deepEqual(iceAdditionalHostAddresses, ['10.20.30.40', '2001:db8::20'], 'none that leads nowhere');
});

test('the STUN list of the settings is the one werift asks: the offer carries the server-reflexive candidate it learned there', async (t) => {
  const stun = await stunServer();
  t.after(() => stun.close());
  const b = await identity('Laptop');
  const sig = introduce(undefined, 'nobody'); // the other end reads the offer and closes: an older PC
  const aEnd = new PcRtc({ log: silentLog, stun: () => [stun.url] });
  await assert.rejects(aEnd.dial(sig.open), /closed/);
  assert.ok(stun.asked() > 0, 'the PC asked the configured server');
  assert.match(String(sig.offers[0]?.sdp), /203\.0\.113\.7 40000 typ srflx/, 'and offers the address it learned there');
});

test('a stranger\'s datagrams at the ICE sockets – STUN-, DTLS- and RTP-shaped and random, from this very address – never end the way, and nothing throws', async (t) => {
  const thrown: unknown[] = [];
  const caught = (error: unknown) => { thrown.push(error); };
  process.on('unhandledRejection', caught);
  process.on('uncaughtException', caught);
  t.after(() => { process.off('unhandledRejection', caught); process.off('uncaughtException', caught); });
  const { channelA, channelB, offer } = await standingWay();
  t.after(() => { channelA.close(); channelB.close(); });
  channelB.onMessage((message) => { const ping = (message as { ping?: number }).ping; if (ping) void channelB.send({ pong: ping }); });
  const ping = (n: number) => new Promise<string>((resolve) => {
    channelA.onMessage((message) => { if ((message as { pong?: number }).pong === n) resolve('pong'); });
    void channelA.send({ ping: n });
  });
  const targets = [...offer.matchAll(/a=candidate:\S+ \d+ udp \d+ (\d+\.\d+\.\d+\.\d+) (\d+) typ host/g)].map((m) => [m[1], Number(m[2])] as const);
  assert.ok(targets.length > 0, 'the dialer\'s ICE sockets, from its offer');
  const stranger = dgram.createSocket('udp4');
  await new Promise<void>((resolve) => stranger.bind(0, resolve));
  t.after(() => stranger.close());
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  let n = 1;
  for (const kind of ['stun', 'dtls', 'rtp', 'random']) {
    for (let i = 0; i < 500; i++) {
      const datagram = Buffer.alloc(1 + Math.floor(random() * 1200));
      for (let j = 0; j < datagram.length; j++) datagram[j] = Math.floor(random() * 256);
      if (kind === 'stun') { datagram[0] = Math.floor(random() * 4); if (datagram.length > 8) datagram.writeUInt32BE(0x2112a442, 4); }
      if (kind === 'dtls') { datagram[0] = 20 + Math.floor(random() * 44); if (datagram.length > 3) { datagram[1] = 0xfe; datagram[2] = 0xfd; } }
      if (kind === 'rtp') datagram[0] = 128 + Math.floor(random() * 64);
      for (const [host, port] of targets) stranger.send(datagram, port, host);
      if (i % 50 === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    const reply = await Promise.race([ping(n++), new Promise<string>((resolve) => setTimeout(() => resolve('no answer'), 5_000))]);
    assert.equal(reply, 'pong', `after 500 ${kind} datagrams the way still carries`);
  }
  assert.deepEqual(thrown, [], 'no unhandled error in this process');
});

// Noah's review of P1 (16.11.2026): fail-closed without the guards, werift's SCTP throw caught.
test('fail-closed: when werift could not be guarded there is no offer – the dial ends failed without fallback', async (t) => {
  assert.equal(onlyFromPairs({ iceTransports: [] } as never), false, 'no ICE internals: no guard');
  assert.equal(guardSctp({} as never, () => undefined), false, 'no SCTP transport: no guard');
  const probe = new RTCPeerConnection({});
  probe.createDataChannel('probe');
  const proto = Object.getPrototypeOf((probe as unknown as { sctpTransport: { sctp: object } }).sctpTransport.sctp) as { handleData: unknown };
  await probe.close();
  const handle = proto.handleData;
  proto.handleData = undefined; // as if werift moved its insides: guardSctp finds no SCTP receive to hold
  t.after(() => { proto.handleData = handle; });
  const lines: string[] = [];
  const keep = (message: string) => { lines.push(message); };
  const log: Logger = { debug: keep, info: keep, warn: keep, error: keep };
  const b = await identity('Laptop');
  const sig = introduce(undefined, 'nobody');
  const aEnd = new PcRtc({ log, stun: () => [] });
  await assert.rejects(aEnd.dial(sig.open), /no direct path \(guard\)/);
  assert.deepEqual(sig.offers, [], 'no offer was sent');
  assert.ok(lines.some((line) => /could not be guarded/.test(line)));
});

test("werift's SCTP receive throws inside its guard: the try hears it, nothing is left unhandled", async (t) => {
  const pc = new RTCPeerConnection({});
  t.after(() => pc.close());
  pc.createDataChannel('autark');
  const thrown: unknown[] = [];
  assert.equal(guardSctp(pc, (error) => thrown.push(error)), true, 'werift 0.27.0: the association is reachable');
  const unhandled: unknown[] = [];
  const note = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', note);
  t.after(() => process.off('unhandledRejection', note));
  const sctp = (pc as unknown as { sctpTransport: { sctp: { handleData(data: unknown): Promise<unknown> } } }).sctpTransport.sctp;
  assert.equal(await sctp.handleData(undefined), undefined, 'a broken packet resolves instead of rejecting');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(thrown.length, 1, 'the try heard the throw');
  assert.ok(thrown[0] instanceof TypeError);
  assert.deepEqual(unhandled, []);
});
