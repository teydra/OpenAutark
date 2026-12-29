// Two PCs behind one home router that gives an outside port to one PC only: each gets an opening of its own, and
// every address a PC elsewhere learns – its address list and what the meeting server says – leads from outside to the
// PC it stands for. Real peer listeners on one port at two loopback addresses (like two PCs in a home), the real
// meeting server and clients; the router is a fake with a table (UPnP), so nothing asks a real one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Socket } from 'node:dgram';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { peerPortMap } from '../../../src/runtime/http/portmap.ts';
import { PeerServer } from '../../../src/runtime/http/peer-server.ts';
import { silentLog } from '../devices/fakes.ts';
import { request } from '../http/fixture.ts';
import type { Timers } from '../../../src/runtime/devices/mesh.ts';
import { link, makePc, reset, startRelay, stopAll, type Pc } from './rig.ts';

const OUTSIDE = '198.51.100.7';
/** The home: each PC's address there, and the loopback address that stands for it here. */
const HOME: Record<string, string> = { '192.168.1.37': '127.0.0.1', '192.168.1.38': '127.0.0.2' };

/** A port free on both loopback addresses, or undefined where 127.0.0.2 is none (macOS). */
const freePort = async (): Promise<number | undefined> => {
  const listen = (port: number, host: string) => new Promise<ReturnType<typeof createServer> | undefined>((resolve) => {
    const server = createServer().once('error', () => resolve(undefined));
    server.listen(port, host, () => resolve(server));
  });
  const first = await listen(0, '127.0.0.2');
  const port = (first?.address() as AddressInfo | undefined)?.port;
  const second = port ? await listen(port, '127.0.0.1') : undefined;
  for (const server of [first, second]) await new Promise<void>((resolve) => { if (server) server.close(() => resolve()); else resolve(); });
  return second ? port : undefined;
};
const PORT = await freePort();
/** The clock as it is before a test holds it: the links to the meeting server keep it, or a jump would cut them as silent. */
const realSet = setTimeout, realClear = clearTimeout;
const real: Timers = { set: (fn, ms) => { const timer = realSet(fn, ms); timer.unref(); return timer; }, clear: (timer) => realClear(timer as NodeJS.Timeout) };
const options = { skip: PORT ? false : 'no 127.0.0.2 on this machine' };

/** The home router: an outside port belongs to the PC that asked first; another PC's request for it is refused (718). */
function router() {
  const table = new Map<number, { client: string; port: number }>();
  const state = { table, off: false, tried: 0 };
  const fetch = (async (_url: string, init?: { headers?: Record<string, string>; body?: string }) => {
    if (state.off) throw new Error('the router does not answer');
    if (!init?.headers) return new Response('<root><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl</controlURL></service></root>');
    const value = (name: string) => new RegExp(`<${name}>([^<]*)<`).exec(init.body ?? '')?.[1] ?? '';
    const action = init.headers.SOAPAction.split('#')[1].replace('"', '');
    const open = Number(value('NewExternalPort'));
    if (action === 'GetExternalIPAddress') return new Response(`<NewExternalIPAddress>${OUTSIDE}</NewExternalIPAddress>`);
    if (action === 'DeletePortMapping') { table.delete(open); return new Response('<ok/>'); }
    const client = value('NewInternalClient');
    if (table.has(open) && table.get(open)!.client !== client) return new Response('<errorCode>718</errorCode>', { status: 500 });
    table.set(open, { client, port: Number(value('NewInternalPort')) });
    return new Response('<ok/>');
  }) as unknown as typeof globalThis.fetch;
  const udp = (): Socket => Object.assign(new EventEmitter(), {
    send(this: EventEmitter, _message: Buffer, port: number, _host: string, done: (error?: Error) => void) {
      done(port === 5351 ? new Error('no NAT-PMP') : undefined);
      if (port === 1900) setImmediate(() => this.emit('message', Buffer.from('HTTP/1.1 200 OK\r\nLOCATION: http://192.168.1.1:5000/desc.xml\r\n\r\n')));
    },
    close: () => undefined, unref: () => undefined,
  }) as unknown as Socket;
  const interfaces = (lan: string) => () => ({ wifi: [{ address: lan, netmask: '255.255.255.0', family: 'IPv4', internal: false } as never] });
  const portmap = (lan: string) => {
    const map = peerPortMap({ log: () => silentLog, routes: async () => ['192.168.1.1'], fetch, udp, interfaces: interfaces(lan) });
    return { map: (port: number) => map.map(port).finally(() => { state.tried++; }) };
  };
  return Object.assign(state, { portmap });
}

/** One PC of the home: its listener behind that router, told to its meeting service as devices/connect.ts does. */
async function atHome(pc: Pc, lan: string, home: ReturnType<typeof router>): Promise<PeerServer> {
  const listener = new PeerServer({
    pairing: { wellKnown: () => ({ app: 'workforce', protocol: 2, deviceId: pc.identity.deviceId, name: pc.name, fingerprint: pc.identity.fingerprint }), handle: async () => ({ ok: true }) },
    mesh: { accept: async () => pc.identity.deviceId }, log: () => silentLog,
    config: () => ({ mode: 'lan', port: PORT! }), linked: () => true,
    hosts: () => [HOME[lan]], advertise: () => [], allowedHosts: () => Object.values(HOME), portmap: home.portmap(lan),
  });
  listener.onChange(() => { pc.port = listener.port(); pc.outsidePort = listener.outsidePort(); pc.meeting.portChanged(); });
  await listener.start();
  return listener;
}

/** Waits without a timer: a test below holds them still. */
async function soon<T>(read: () => T, ok: (value: T) => boolean, what: string): Promise<T> {
  const end = performance.now() + 8_000;
  for (;;) {
    const value = read();
    if (ok(value)) return value;
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function stage(relayUrl: string) {
  const [desk, lap, away] = [await makePc('Desk', relayUrl, { timers: real }), await makePc('Lap', relayUrl, { timers: real }), await makePc('Away', relayUrl, { timers: real })];
  link(desk, away); link(lap, away);
  /** What the meeting server tells the PC elsewhere about `pc`, for a version that still dials it. It sees every PC on 127.0.0.1 here: only the port counts. */
  const said = new Map<unknown, string[]>();
  const client = away.meeting.relay as unknown as { seen(entry: Record<string, unknown>): Promise<void> };
  const seen = client.seen.bind(client);
  client.seen = (entry) => { said.set(entry.fp, (entry.addrs as string[] | undefined) ?? []); return seen(entry); };
  const hint = (pc: Pc) => (away.meeting.relay.online(pc.identity.fingerprint) ? said.get(pc.identity.fingerprint) ?? [] : []).map((address) => Number(new URL(address).port));
  for (const pc of [desk, lap, away]) pc.meeting.start();
  return { desk, lap, away, hint };
}

test('two PCs behind one router that refuses the second port: each address and each hint of the meeting server leads from outside to its own PC', options, async (t) => {
  const relay = await startRelay();
  const home = router();
  const { desk, lap, away, hint } = await stage(relay.url);
  const listeners: PeerServer[] = [];
  t.after(async () => { await Promise.all(listeners.map((listener) => listener.close())); stopAll([desk, lap, away]); reset(); await relay.close(); });
  /** Who answers a dial from the internet to the router's `port`. */
  const whoAt = async (port: number): Promise<string> => {
    const to = home.table.get(port);
    if (!to) return 'nobody';
    return (await request(to.port, { host: HOME[to.client], path: '/.well-known/workforce' })).json().deviceId as string;
  };

  listeners.push(await atHome(desk, '192.168.1.37', home));
  await soon(() => listeners[0].addresses(), (list) => list.length > 0, 'the first PC\'s opening');
  listeners.push(await atHome(lap, '192.168.1.38', home));
  await soon(() => listeners[1].addresses(), (list) => list.length > 0, 'the second PC\'s opening');
  assert.deepEqual([listeners[0].port(), listeners[1].port()], [PORT, PORT], 'at home both are dialed on the same port');

  for (const [pc, listener] of [[desk, listeners[0]], [lap, listeners[1]]] as const) {
    const url = new URL(listener.addresses()[0]);
    assert.equal(url.hostname, OUTSIDE);
    assert.equal(await whoAt(Number(url.port)), pc.identity.deviceId, `${pc.name}: its address list`);
    const [port] = await soon(() => hint(pc), (ports) => ports[0] === Number(url.port), `the meeting server's word about ${pc.name}`);
    assert.equal(await whoAt(port), pc.identity.deviceId, `${pc.name}: the meeting server`);
  }
});

test('an opening that comes, and one the router takes back, reach the PC that was told the port before', options, async (t) => {
  const relay = await startRelay();
  const home = router();
  home.table.set(PORT!, { client: '192.168.1.99', port: PORT! }); // another PC of the home holds the first one
  const { desk, lap, away, hint } = await stage(relay.url);
  let listener: PeerServer | undefined;
  t.after(async () => { t.mock.timers.reset(); await listener?.close(); stopAll([desk, lap, away]); reset(); await relay.close(); });
  await soon(() => away.meeting.relay.online(desk.identity.fingerprint), Boolean, 'both at the meeting server');

  home.off = true;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  listener = await atHome(desk, '192.168.1.37', home);
  await soon(() => hint(desk), (ports) => ports[0] === PORT, 'its own port while the router gives none');
  const again = async (ms: number, what: string, ok: (port: number) => boolean) => { t.mock.timers.tick(ms); return (await soon(() => hint(desk), (ports) => ports.length > 0 && ok(ports[0]), what))[0]; };

  // The next try's timer stands only once the first try has ended: a clock moved on before that would never reach it.
  await soon(() => home.tried, (tried) => tried > 0, 'the end of the first try');
  await new Promise((resolve) => setImmediate(resolve));
  home.off = false;
  const outside = await again(60_000, 'the port the router gave', (port) => port !== PORT);
  assert.equal(home.table.get(outside)?.client, '192.168.1.37');
  assert.deepEqual(listener.addresses(), [`http://${OUTSIDE}:${outside}`]);

  home.off = true;
  assert.equal(await again(30 * 60_000, 'the loss of that port', (port) => port !== outside), PORT, 'a forward set by hand may still lead to its own port');
  assert.deepEqual(listener.addresses(), []);
});
