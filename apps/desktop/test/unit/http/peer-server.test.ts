// Dedicated peer listener (MP1): serves only the linked-PC routes (everything else answers 404),
// opens while this PC's own connect request holds it or a PC is linked and closes otherwise – without
// cutting established peer sockets –, falls back to another port when the configured one is taken,
// reports bind errors with their code, re-opens on a changed tailnet address and advertises its
// addresses. Real sockets on an injected 127.0.0.1 listen host; fake mesh and fake pairing routes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type os from 'node:os';
import WebSocket from 'ws';
import { Bus } from '../../../src/runtime/bus.ts';
import type { SocketLike } from '../../../src/runtime/devices/channel.ts';
import { dialPeer } from '../../../src/runtime/compose/peer-dial.ts';
import { firstOpen } from '../../../src/runtime/devices/reach.ts';
import { DEFAULT_PEER_PORT, PeerServer, hasLinkedPc, readPeerFallback, type PeerMode, type PeerServerDeps } from '../../../src/runtime/http/peer-server.ts';
import type { PairingHttp } from '../../../src/runtime/http/types.ts';
import { globalIpv6, peerAddresses } from '../../../src/runtime/pwa/urls.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';
import { validateSettings } from '../../../src/runtime/settings/validate.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { DEFAULT_RELAY } from '../../../src/shared/model/relay.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { MemoryLogger } from '../fakes.ts';
import { openSocket, request } from './fixture.ts';

/** Whether this machine has an IPv6 loopback address at all: '::1' stands here for the '::' a PC with IPv6 listens on. */
const IPV6 = await new Promise<boolean>((resolve) => {
  const probe = createServer().once('error', () => resolve(false));
  probe.listen(0, '::1', () => probe.close(() => resolve(true)));
});
const ipv6 = { skip: IPV6 ? false : 'no ::1 on this machine' };
const BOTH = ['127.0.0.1', '::1'];

type Interfaces = NodeJS.Dict<os.NetworkInterfaceInfo[]>;
const nic = (address: string) => ({ address, family: 'IPv4', internal: false, netmask: '255.255.0.0', mac: '00:00:00:00:00:00', cidr: null }) as unknown as os.NetworkInterfaceInfo;
const INTERFACES: Interfaces = { lo: [{ ...nic('127.0.0.1'), internal: true }], wifi: [nic('192.168.1.20')], cable: [nic('169.254.7.7')], ts: [nic('100.64.0.5')] };

const device = (patch: Partial<Device>): Device => ({
  id: 'dev_other00000001', name: 'Tower', kind: 'pc', role: 'home', fingerprint: 'ab', addresses: [], caps: {}, status: 'offline', self: false, ...patch,
});

function fixture(options: { mode?: PeerMode; port?: number; linked?: boolean; hosts?: string[] | null; interfaces?: Interfaces; remembered?: number; pairing?: () => PairingHttp; portmap?: PeerServerDeps['portmap']; pinhole?: PeerServerDeps['pinhole']; phones?: PeerServerDeps['phones'] } = {}) {
  const config = { mode: options.mode ?? 'lan', port: options.port ?? 0 };
  let linked = options.linked ?? false;
  let hostCalls = 0;
  const bus = new Bus((error) => { throw error; });
  const pairCalls: Array<{ body: unknown; remote: { address?: string } }> = [];
  const fake: PairingHttp = {
    wellKnown: () => ({ app: 'workforce', protocol: 1, deviceId: 'dev_self00000001', name: 'Desk', fingerprint: 'ff' }),
    handle: async (body, remote) => { pairCalls.push({ body, remote }); return { ok: true }; },
  };
  const pairing = options.pairing ?? (() => fake);
  const accepted: SocketLike[] = [];
  const log = new MemoryLogger();
  const remembered: number[] = options.remembered ? [options.remembered] : [];
  const stored: number[] = [];
  const server = new PeerServer({
    pairing: { wellKnown: () => pairing().wellKnown(), handle: (body, remote) => pairing().handle(body, remote) },
    mesh: { accept: async (socket) => { accepted.push(socket); return 'dev_peer00000001'; } },
    log: () => log,
    bus,
    config: () => config,
    linked: () => linked,
    hosts: options.hosts === null ? undefined : () => { hostCalls++; return options.hosts ?? ['127.0.0.1']; },
    interfaces: () => options.interfaces ?? INTERFACES,
    remember: { get: () => remembered.at(-1), set: (port) => { stored.push(port); remembered.push(port); } },
    fallbackAddresses: () => ['http://10.9.9.9:47811'],
    ...(options.portmap ? { portmap: options.portmap } : {}),
    ...(options.pinhole ? { pinhole: options.pinhole } : {}),
    ...(options.phones ? { phones: options.phones } : {}),
  });
  const states: string[] = [];
  server.onChange((state) => states.push(state.status));
  let opened = 0;
  server.onOpened(() => { opened++; });
  return {
    server, bus, config, pairCalls, accepted, stored, states,
    /** What the log says of the port it got. */
    portLines: () => log.entries.filter((entry) => /\bport\b/.test(entry.message)).map(({ level, message, data }) => [level, message, data]),
    setLinked(value: boolean) { linked = value; },
    get opened() { return opened; },
    get hostCalls() { return hostCalls; },
  };
}

/** A free loopback port (listened on once, then released). */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

const refused = (port: number) => request(port, { path: '/.well-known/workforce' }).then(() => false, (error: NodeJS.ErrnoException) => error.code === 'ECONNREFUSED');

test('serves only /.well-known/workforce, POST /peer/pair and the /peer upgrade; everything else is 404', async () => {
  const f = fixture({ linked: true });
  await f.server.start();
  try {
    const port = f.server.port()!;
    assert.ok(port > 0);
    const known = await request(port, { path: '/.well-known/workforce' });
    assert.equal(known.status, 200);
    assert.equal(known.json().deviceId, 'dev_self00000001');
    const pair = await request(port, { method: 'POST', path: '/peer/pair', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'link' }) });
    assert.equal(pair.status, 200);
    assert.deepEqual(f.pairCalls.map((call) => call.remote.address), ['127.0.0.1']);

    for (const path of ['/', '/index.html', '/main.js', '/rpc', '/ws', `/files/${'a'.repeat(64)}`, '/mcp', '/mcp/abcdefghijklmnop1234', '/sandbox/app', '/peer/other']) {
      assert.equal((await request(port, { path })).status, 404, path);
    }
    assert.equal((await request(port, { method: 'POST', path: '/rpc', headers: { 'content-type': 'application/json' }, body: '{"id":1,"method":"pwa.exchange"}' })).status, 404);
    assert.equal((await request(port, { path: '/peer' })).status, 426);
    await assert.rejects(openSocket(`ws://127.0.0.1:${port}/ws`), /status 404/);
    await assert.rejects(openSocket(`ws://127.0.0.1:${port}/mcp`), /status 404/);

    // Host allowlist (DNS rebinding) and Origin checks are the same as on the runtime server.
    assert.equal((await request(port, { path: '/.well-known/workforce', headers: { host: 'evil.example' } })).status, 403);
    const foreign = await request(port, { method: 'POST', path: '/peer/pair', headers: { 'content-type': 'application/json', origin: 'http://evil.example' }, body: '{}' });
    assert.equal(foreign.status, 403);
    await assert.rejects(openSocket(`ws://127.0.0.1:${port}/peer`, { origin: 'http://evil.example' }), /status 403/);
    assert.equal(f.pairCalls.length, 1, 'refused requests never reach pairing');

    const ws = await openSocket(`ws://127.0.0.1:${port}/peer`);
    assert.equal(f.accepted.length, 1, 'the /peer upgrade goes to the mesh');
    ws.close();
  } finally {
    await f.server.close();
  }
});

test('a hold opens it and advertises its addresses; releasing it closes it when no PC is linked', async () => {
  const f = fixture();
  await f.server.start();
  try {
    assert.equal(f.server.state().status, 'closed');
    assert.equal(f.server.port(), undefined);
    assert.deepEqual(f.server.addresses(), ['http://10.9.9.9:47811'], 'while closed: the fallback addresses');

    const release = await f.server.hold();
    const port = f.server.port()!;
    assert.ok(port > 0, 'the hold opened the listener');
    assert.deepEqual(f.server.addresses(), [`http://100.64.0.5:${port}`, `http://192.168.1.20:${port}`, `http://169.254.7.7:${port}`]);
    assert.equal((await request(port, { path: '/.well-known/workforce' })).status, 200);

    release();
    release(); // a second release changes nothing
    await f.server.update();
    assert.equal(f.server.state().status, 'closed');
    assert.equal(await refused(port), true, 'nothing listens after the hold ended');

    // A linked PC keeps it open after the hold ends.
    const again = await f.server.hold();
    f.setLinked(true);
    again();
    await f.server.update();
    assert.equal(f.server.state().status, 'open');
    assert.deepEqual(f.states, ['open', 'closed', 'open']);
    assert.equal(f.opened, 2);
  } finally {
    await f.server.close();
  }
});

test('device and settings events open, move and close it; mode off never opens', async () => {
  const f = fixture();
  await f.server.start();
  try {
    assert.equal(f.server.state().status, 'closed');
    f.setLinked(true);
    f.bus.emit('device.upserted', device({}));
    await f.server.update();
    assert.equal(f.server.state().status, 'open');
    assert.equal(f.opened, 1, 'the open hook fires (main.ts dials linked PCs then)');

    f.config.mode = 'tailscale';
    f.bus.emit('settings.updated', defaultSettings() as Settings);
    await f.server.update();
    assert.deepEqual({ status: f.server.state().status, mode: f.server.state().mode }, { status: 'open', mode: 'tailscale' });
    assert.equal(f.opened, 2, 'a new mode reopens the listener');
    assert.deepEqual(f.server.addresses(), [`http://100.64.0.5:${f.server.port()}`], 'tailscale mode advertises tailnet addresses only');

    f.config.mode = 'off';
    f.bus.emit('settings.updated', defaultSettings() as Settings);
    await f.server.update();
    assert.equal(f.server.state().status, 'off');
    assert.equal(f.server.port(), undefined);
    const release = await f.server.hold();
    assert.equal(f.server.state().status, 'off', 'a pairing does not open it either');
    release();

    f.config.mode = 'lan';
    f.setLinked(false);
    f.bus.emit('device.upserted', { id: 'dev_other00000001', status: 'revoked', revokedAt: 1 } as never);
    await f.server.update();
    assert.equal(f.server.state().status, 'closed');
  } finally {
    await f.server.close();
  }
});

test('closing the listener keeps established peer sockets; shutdown closes them', async () => {
  const f = fixture();
  await f.server.start();
  const release = await f.server.hold();
  const port = f.server.port()!;
  const ws = await openSocket(`ws://127.0.0.1:${port}/peer`);
  try {
    release();
    await f.server.update();
    assert.equal(f.server.state().status, 'closed');
    assert.equal(await refused(port), true, 'no new connections');
    assert.equal(ws.readyState, WebSocket.OPEN, 'the established peer socket stays');
    const received = new Promise<string>((resolve) => ws.once('message', (data) => resolve(String(data))));
    f.accepted[0].send('still connected');
    assert.equal(await received, 'still connected');
  } finally {
    const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)));
    await f.server.close();
    assert.equal(await closed, 1001, 'shutdown closes the peer sockets');
  }
});

test('a taken port falls back to another free port and remembers it; a remembered port comes next', async () => {
  const blocker: Server = createServer();
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const busy = (blocker.address() as AddressInfo).port;
  try {
    const f = fixture({ port: busy, linked: true });
    await f.server.start();
    const chosen = f.server.port()!;
    assert.ok(chosen > 0 && chosen !== busy);
    assert.deepEqual(f.stored, [chosen], 'the fallback is remembered (linked PCs stored it)');
    await f.server.close();
    assert.deepEqual(f.portLines(), [['warn', 'peer listener port busy; using another port', { configured: busy, busy: [busy], port: chosen }]]);

    const remembered = await freePort();
    const g = fixture({ port: busy, linked: true, remembered });
    await g.server.start();
    assert.equal(g.server.port(), remembered);
    assert.deepEqual(g.stored, [], 'nothing new to remember');
    assert.equal((await request(remembered, { path: '/.well-known/workforce' })).status, 200);
    await g.server.close();
  } finally {
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
  }
});

test('29.11.2026 two companies on one PC keep their own peer port whichever starts first', async () => {
  const configured = await freePort(); // both companies have the same configured port (47812 by default)
  const first = fixture({ port: configured, linked: true });
  const second = fixture({ port: configured, linked: true });
  await first.server.start();
  await second.server.start();
  const fallback = second.server.port()!;
  assert.equal(first.server.port(), configured);
  assert.ok(fallback > 0 && fallback !== configured);
  assert.deepEqual(second.stored, [fallback], 'the second company remembers its fallback');
  await second.server.close();
  await first.server.close();

  // The restart in the other order (an update starts the companies as they come): each keeps its port, so the phone or
  // PC that stored `fallback` reaches the second company again, never the first one's listener.
  const secondAgain = fixture({ port: configured, linked: true, remembered: fallback });
  const firstAgain = fixture({ port: configured, linked: true });
  await secondAgain.server.start();
  await firstAgain.server.start();
  try {
    assert.equal(secondAgain.server.port(), fallback, 'the second company keeps its fallback although the configured port was free');
    assert.equal(firstAgain.server.port(), configured, 'the first company keeps the configured port');
    assert.deepEqual([...secondAgain.stored, ...firstAgain.stored], [], 'nothing new to remember');
    assert.deepEqual(secondAgain.portLines(), [['info', 'peer listener keeps the port it chose before', { configured, port: fallback }]], '22.12.2026: nothing was busy, so nothing warns');
    assert.deepEqual(firstAgain.portLines(), []);
  } finally {
    await firstAgain.server.close();
    await secondAgain.server.close();
  }
});

test('29.11.2026 a dial meant for another company on this PC is refused before the upgrade (421), so the race takes the right one', async () => {
  const fp = (c: string) => c.repeat(64);
  const company = (fingerprint: string): PairingHttp => ({ wellKnown: () => ({ app: 'workforce', protocol: 1, fingerprint }), handle: async () => ({ ok: true }) });
  const phoneCalls: string[] = [];
  const phones = (name: string) => ({ acceptDirect: async () => { phoneCalls.push(name); return 'dev_phone0000001'; } });
  const configured = await freePort();
  const other = fixture({ port: configured, linked: true, pairing: () => company(fp('a')), phones: phones('other') });
  const mine = fixture({ port: configured, linked: true, pairing: () => company(fp('b')), phones: phones('mine') });
  await other.server.start();
  await mine.server.start();
  try {
    const wrong = other.server.port()!;
    const right = mine.server.port()!;
    assert.notEqual(wrong, right);
    await assert.rejects(openSocket(`ws://127.0.0.1:${wrong}/peer?to=${fp('b')}`), /status 421/, 'a linked PC that meant the other company');
    await assert.rejects(openSocket(`ws://127.0.0.1:${wrong}/peer/phone?to=${fp('b')}`), /status 421/, 'a phone that meant the other company');
    assert.deepEqual({ accepted: other.accepted.length, phones: phoneCalls }, { accepted: 0, phones: [] }, 'the other company never runs a handshake (no 4003 "unlinked")');

    // A linked PC dials every stored address at once (devices/reach.ts firstOpen): the other company's never opens.
    for (const order of [[wrong, right], [right, wrong]]) {
      const socket = await firstOpen(order.map((port) => () => dialPeer(`http://127.0.0.1:${port}`, 2_000, fp('B')))); // hex in either case
      socket.close();
    }
    assert.deepEqual({ other: other.accepted.length, mine: mine.accepted.length }, { other: 0, mine: 2 });

    const phone = await openSocket(`ws://127.0.0.1:${right}/peer/phone?to=${fp('b')}`);
    phone.close();
    assert.deepEqual(phoneCalls, ['mine'], 'the phone reaches the company it meant');
    const older = await openSocket(`ws://127.0.0.1:${wrong}/peer`); // an older app names no PC: as before
    older.close();
    assert.equal(other.accepted.length, 1);
  } finally {
    await mine.server.close();
    await other.server.close();
  }
});

test('the remembered fallback belongs to the configured port it stood in for', () => {
  assert.equal(readPeerFallback({ port: 63140, configured: 47812 }, 47812), 63140);
  assert.equal(readPeerFallback({ port: 63140, configured: 47812 }, 50000), undefined, 'the person set another port: theirs counts');
  assert.equal(readPeerFallback(63140, DEFAULT_PEER_PORT), 63140, 'a plain number (before 0.3.24) stood in for the default port');
  assert.equal(readPeerFallback(63140, 50000), undefined);
  for (const bad of [undefined, null, 0, 70_000, 1.5, 'x', { port: 0, configured: 47812 }, { port: 63140 }]) assert.equal(readPeerFallback(bad, 47812), undefined, JSON.stringify(bad));
});

test('a bind error is reported with its code and retried only on refresh; no tailnet → NO_TAILNET', async () => {
  const f = fixture({ hosts: ['192.0.2.1'], port: 47999 }); // TEST-NET-1: not an address of this PC
  await f.server.start();
  try {
    const release = await f.server.hold();
    const state = f.server.state();
    assert.equal(state.status, 'error');
    assert.equal(state.error, 'EADDRNOTAVAIL');
    assert.deepEqual(state.addresses, []);
    const calls = f.hostCalls;
    await f.server.update();
    assert.equal(f.hostCalls, calls, 'device events do not retry a failed listen');
    await f.server.refresh();
    assert.equal(f.hostCalls, calls + 1, 'refresh (resume, a new pairing) tries again');
    release();
    await f.server.update();
    assert.deepEqual({ status: f.server.state().status, error: f.server.state().error }, { status: 'closed', error: undefined });
  } finally {
    await f.server.close();
  }

  const g = fixture({ mode: 'tailscale', hosts: null, interfaces: { wifi: [nic('192.168.1.20')] } });
  await g.server.start();
  try {
    const release = await g.server.hold();
    assert.deepEqual({ status: g.server.state().status, error: g.server.state().error }, { status: 'error', error: 'NO_TAILNET' });
    release();
  } finally {
    await g.server.close();
  }
});

test('tailscale mode: a changed tailnet address re-opens the listener there; a tailnet that appears ends NO_TAILNET', async () => {
  const hosts = ['127.0.0.1'];
  const f = fixture({ mode: 'tailscale', linked: true, hosts });
  await f.server.start();
  try {
    assert.equal(f.server.state().status, 'open');
    await f.server.update();
    assert.equal(f.opened, 1, 'the same tailnet address keeps the listener');
    hosts.splice(0, 1, 'localhost'); // this PC got another tailnet IP
    f.bus.emit('device.upserted', device({ status: 'offline' })); // e.g. a linked PC's link dropped
    await f.server.update();
    assert.deepEqual({ status: f.server.state().status, opened: f.opened }, { status: 'open', opened: 2 }, 're-opened on the new address');

    hosts.splice(0, 1); // no tailnet address
    await f.server.update();
    assert.deepEqual({ status: f.server.state().status, error: f.server.state().error }, { status: 'error', error: 'NO_TAILNET' });
    hosts.push('127.0.0.1'); // the tailnet is back: the next device event opens it, no resume needed
    await f.server.update();
    assert.deepEqual({ status: f.server.state().status, opened: f.opened }, { status: 'open', opened: 3 });
    assert.equal((await request(f.server.port()!, { path: '/.well-known/workforce' })).status, 200);
  } finally {
    await f.server.close();
  }
});

test('peer addresses: tailnet first, LAN next, link-local last, at most 8; tailscale lists the tailnet only', () => {
  assert.deepEqual(peerAddresses(47812, () => INTERFACES), ['http://100.64.0.5:47812', 'http://192.168.1.20:47812', 'http://169.254.7.7:47812']);
  assert.deepEqual(peerAddresses(47812, () => INTERFACES, 'tailscale'), ['http://100.64.0.5:47812']);
  const many: Interfaces = { lan: Array.from({ length: 12 }, (_, i) => nic(`10.0.0.${i + 1}`)) };
  assert.equal(peerAddresses(1, () => many).length, 8);
});

test('B-078 peer addresses: global IPv6 after the LAN (at most two), never link-local, ULA or Teredo', () => {
  const v6 = (address: string, scopeid = 0) => ({ address, family: 'IPv6', internal: false, netmask: 'ffff:ffff:ffff:ffff::', mac: '00:00:00:00:00:00', cidr: null, scopeid }) as unknown as os.NetworkInterfaceInfo;
  const withV6: Interfaces = { ...INTERFACES, wifi6: [v6('2a02:810d:1::5'), v6('fe80::1', 7), v6('fd00::2'), v6('2001:0:53aa::1'), v6('2a02:810d:1::6'), v6('2a02:810d:1::7')] };
  assert.deepEqual(globalIpv6(() => withV6), ['2a02:810d:1::5', '2a02:810d:1::6', '2a02:810d:1::7']);
  assert.deepEqual(peerAddresses(47812, () => withV6), [
    'http://100.64.0.5:47812', 'http://192.168.1.20:47812', 'http://[2a02:810d:1::5]:47812', 'http://[2a02:810d:1::6]:47812', 'http://169.254.7.7:47812',
  ]);
  assert.deepEqual(peerAddresses(47812, () => withV6, 'tailscale'), ['http://100.64.0.5:47812']);
});

test('B-078 the router\'s mapping joins the addresses first while open, and goes when the listener closes', async () => {
  let removed = 0;
  const portmap = { map: async (port: number) => ({ url: `http://203.0.113.7:${port}`, via: 'upnp' as const, lease: 3600, remove: async () => { removed++; } }) };
  const f = fixture({ linked: true, port: 0, portmap });
  const states: string[][] = [];
  f.server.onChange((state) => states.push(state.addresses));
  try {
    await f.server.start();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const port = f.server.port()!;
    assert.equal(f.server.addresses()[0], `http://203.0.113.7:${port}`);
    assert.ok(states.some((list) => list[0] === `http://203.0.113.7:${port}`), 'the linked PCs hear it');
  } finally {
    await f.server.close();
  }
  assert.equal(removed, 1, 'removed on close');
});

test('b7 G1 the IPv6 pinhole only when the router maps no public IPv4 port, and it goes when the listener closes', ipv6, async () => {
  for (const mapped of [true, false]) {
    const asked: number[] = [];
    let removed = 0;
    const portmap = { map: async (port: number) => (mapped ? { url: `http://203.0.113.7:${port}`, via: 'upnp' as const, lease: 3600, remove: async () => undefined } : undefined) };
    const pinhole = { map: async (port: number) => { asked.push(port); return { url: `http://[2a02:8071::5]:${port}`, via: 'pcp' as const, lease: 3600, remove: async () => { removed++; } }; } };
    const f = fixture({ linked: true, port: 0, hosts: BOTH, portmap, pinhole });
    try {
      await f.server.start();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.deepEqual(asked, mapped ? [] : [f.server.port()], mapped ? 'a mapped IPv4 port needs no pinhole' : 'the gap: the pinhole');
      assert.ok(!f.server.addresses().some((url) => url.includes('2a02:8071::5')), 'the pinhole advertises nothing of its own: the global IPv6 addresses already are');
    } finally {
      await f.server.close();
    }
    assert.equal(removed, mapped ? 0 : 1);
  }
});

test('5.1.7 the IPv6 pinhole comes when the router loses the mapping and goes when it maps again', ipv6, async (t) => {
  let mapped = true;
  const holes: string[] = [];
  const portmap = { map: async (port: number) => (mapped ? { url: `http://203.0.113.7:${port}`, via: 'upnp' as const, lease: 3600, remove: async () => undefined } : undefined) };
  const pinhole = { map: async (port: number) => { holes.push('open'); return { url: `http://[2a02:8071::5]:${port}`, via: 'pcp' as const, lease: 36_000, remove: async () => { holes.push('gone'); } }; } };
  const f = fixture({ linked: true, port: 0, hosts: BOTH, portmap, pinhole });
  const settled = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await f.server.start();
    await settled();
    const outside = `http://203.0.113.7:${f.server.port()}`;
    assert.deepEqual([f.server.addresses()[0], holes], [outside, []]);
    mapped = false;
    t.mock.timers.tick(1_800_000); await settled(); // half the lease: the renewal the router refuses
    assert.deepEqual([f.server.addresses().includes(outside), holes], [false, ['open']], 'lost: the IPv6 way opens');
    mapped = true;
    t.mock.timers.tick(60_000); await settled();
    assert.deepEqual([f.server.addresses()[0], holes], [outside, ['open', 'gone']], 'back: it is no longer needed');
  } finally {
    t.mock.timers.reset();
    await f.server.close();
  }
  assert.deepEqual(holes, ['open', 'gone'], 'closed: nothing is left open');
});

test('linked PCs and the peer settings', () => {
  assert.equal(hasLinkedPc([device({ self: true })]), false);
  assert.equal(hasLinkedPc([device({ status: 'revoked' }), device({ kind: 'phone', role: 'client' })]), false);
  assert.equal(hasLinkedPc([device({ status: 'pairing' })]), true);
  assert.equal(hasLinkedPc([device({ status: 'offline' })]), true);

  const settings = defaultSettings({ locale: 'en-US', timezone: 'UTC' });
  assert.deepEqual(settings.devices, { peer: 'lan', peerPort: 47812, findable: true, relay: DEFAULT_RELAY, rtc: true, stun: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'], meetingRelay: true, wakeHelper: true }); // 0.3.19: Wake while closed on // F25: WebRTC way on, Cloudflare's STUN; B-072: Autark's own meeting server
  assert.throws(() => validateSettings({ ...settings, devices: { peer: 'wifi' as PeerMode, peerPort: 47812 } }), /devices\.peer/);
  assert.throws(() => validateSettings({ ...settings, devices: { peer: 'lan', peerPort: 70_000 } }), /devices\.peerPort/);
});

test('no IPv6 pinhole while this PC has no listener on IPv6; an address that comes later gets the listener first, then the pinhole', ipv6, async (t) => {
  const holes: number[] = [];
  const pinhole = { map: async (port: number) => { holes.push(port); return { url: `http://[2a02:8071::5]:${port}`, via: 'pcp' as const, lease: 36_000, remove: async () => undefined }; } };
  const hosts = ['127.0.0.1']; // this PC started without IPv6
  const f = fixture({ linked: true, port: 0, hosts, portmap: { map: async () => undefined }, pinhole });
  const settled = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
  const other = createServer();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await f.server.start();
    await settled();
    t.mock.timers.tick(1_800_000); await settled(); // the router says no again
    assert.deepEqual(holes, [], 'nothing of this PC listens there');

    const port = f.server.port()!;
    await new Promise<void>((resolve, reject) => { other.once('error', reject).listen(port, '::1', () => resolve()); }); // another program has the port on IPv6
    hosts.push('::1');
    await f.server.refresh(); await settled();
    t.mock.timers.tick(1_800_000); await settled();
    assert.deepEqual(holes, [], 'the internet would reach that program');

    await new Promise((resolve) => other.close(resolve));
    await f.server.refresh(); await settled();
    assert.deepEqual([holes, f.server.port(), f.opened], [[port], port, 1], 'its own listener now, on the same port, never closed in between');
    await f.server.refresh(); await settled();
    assert.deepEqual(holes, [port], 'asked for once');
  } finally {
    t.mock.timers.reset();
    if (other.listening) await new Promise((resolve) => other.close(resolve));
    await f.server.close();
  }
});
