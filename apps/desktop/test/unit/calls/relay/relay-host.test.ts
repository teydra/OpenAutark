// This PC as a relay (runtime/calls/relay/relay-host.ts) with a pretended process, router and clock: before the app
// keeps it open, a meeting opens it and its end takes the port, the process and the router's mappings away; kept open, only
// the person's switch or nobody left who may need it does, and until somebody may need it the router is asked nothing; links have caps of their own; it opens nothing where the person said no, where Windows would ask, or where no router lets it through; what it hands out names no address of the
// home network to people outside.
// Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { RelayHost, type HostDeps, type Proof, type RelayPlace } from '../../../../src/runtime/calls/relay/relay-host.ts';
import type { RelayEvents } from '../../../../src/runtime/calls/relay/relay-process.ts';
import type { Word } from '../../../../src/runtime/calls/relay/turn.ts';

const LAN = '192.168.178.20';
const SIX = '2003:db:1:2::20';
const words = (from: string, count = 1): Word[] => Array.from({ length: count }, (_, i) => ({ name: `${from}-login-${i}`, word: `${from}-secret-${i}` }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const interfaceOf = (address: string, family: 'IPv4' | 'IPv6') => ({ address, family, internal: false, netmask: family === 'IPv4' ? '255.255.255.0' : 'ffff:ffff:ffff:ffff::', mac: '02:00:00:00:00:01', cidr: null, ...(family === 'IPv6' ? { scopeid: 0 } : {}) }) as unknown as os.NetworkInterfaceInfo;

function rig(t: TestContext, options: { router?: string | false; enabled?: boolean; wanted?: boolean; firewall?: boolean; six?: boolean; own?: string; asInApp?: boolean } = {}) {
  const seen = { processes: 0, stopped: 0, mapped: new Set<string>(), asked: 0, holds: [] as Array<{ meeting: string; words: readonly Word[] }>, opened: [] as string[][], events: [] as RelayEvents[] };
  const state = { now: 1_000_000, enabled: options.enabled ?? true, wanted: options.wanted ?? true, proof: undefined as Proof | undefined, lan: options.own ?? LAN, firewall: options.firewall ?? true, router: options.router ?? '93.184.216.34' };
  const mapper = (what: string, host: () => string | false) => ({
    async map(port: number) {
      seen.asked++;
      const outside = host();
      if (!outside) return undefined;
      seen.mapped.add(what);
      return { url: `http://${outside}:${port}`, via: 'nat-pmp' as const, lease: 600, remove: async () => { seen.mapped.delete(what); } };
    },
  });
  const deps: HostDeps = {
    log: () => ({ info() {}, warn() {}, error() {}, debug() {} }) as never,
    enabled: () => state.enabled,
    wanted: () => state.wanted,
    firewall: async () => state.firewall,
    start: (events) => {
      seen.processes++;
      seen.events.push(events);
      return {
        open: async (addresses, port) => { seen.opened.push([...addresses]); return { port, addresses: [...addresses] }; },
        hold: async (meeting, list) => { seen.holds.push({ meeting, words: list }); },
        stop: () => { seen.stopped++; },
      };
    },
    portmap: (protocol) => mapper(protocol, () => state.router) as never,
    pinhole: (protocol) => mapper(`${protocol}6`, () => (options.six ? '[::1]' : false)) as never,
    mapped: () => false,
    proof: { get: () => state.proof, set: (proof) => { state.proof = proof; } },
    ...(options.asInApp ? {} : { interfaces: () => ({ Ethernet: [interfaceOf(state.lan, 'IPv4'), ...(options.six ? [interfaceOf(SIX, 'IPv6')] : [])] }) }),
    gateways: async () => ['192.168.178.1'],
    now: () => state.now,
  };
  const host = new RelayHost(deps);
  t.after(() => host.stop());
  return { host, seen, state };
}
const place = (answer: unknown): RelayPlace => { assert.ok(answer && !('no' in (answer as object)), JSON.stringify(answer)); return answer as RelayPlace; };

test('before the app keeps it open a meeting opens it: afterwards the process and both mappings are gone', async (t) => {
  const { host, seen } = rig(t);
  assert.deepEqual(await host.offer(), { proven: false, mapped: false });
  assert.deepEqual([seen.processes, seen.asked], [0, 0], 'being asked opens nothing');
  const at = place(await host.hold('pc-a', 'call-1', words('one', 3)));
  assert.deepEqual(at.outside, ['turn:93.184.216.34:47815?transport=udp', 'turn:93.184.216.34:47815?transport=tcp']);
  assert.deepEqual(at.inside, [`turn:${LAN}:47815?transport=udp`, `turn:${LAN}:47815?transport=tcp`]);
  assert.deepEqual([...seen.mapped].sort(), ['TCP', 'UDP']);
  place(await host.hold('pc-b', 'call-2', words('two')));
  assert.equal(seen.processes, 1, 'one relay for all meetings');
  await host.end('pc-a', 'call-1');
  assert.deepEqual([seen.stopped, seen.mapped.size, host.running], [0, 2, 1], 'the other meeting goes on');
  assert.deepEqual(seen.holds.at(-1), { meeting: 'pc-a|call-1', words: [] }, 'its logins end at once');
  await host.end('pc-b', 'call-1');
  assert.equal(host.running, 1, 'a PC ends its own meetings only');
  await host.end('pc-b', 'call-2');
  assert.deepEqual([seen.stopped, seen.mapped.size, host.running], [1, 0, 0]);
});

test('a meeting nobody renews ends by itself', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { host, seen, state } = rig(t);
  place(await host.hold('pc-a', 'call-1', words('one')));
  state.now += 4 * 60_000;
  t.mock.timers.tick(15_000);
  await settle();
  assert.equal(host.running, 1);
  place(await host.hold('pc-a', 'call-1', words('one')));
  state.now += 4 * 60_000;
  t.mock.timers.tick(15_000);
  await settle();
  assert.equal(host.running, 1, 'renewed');
  state.now += 2 * 60_000;
  t.mock.timers.tick(15_000);
  await settle();
  assert.deepEqual([host.running, seen.stopped, seen.mapped.size], [0, 1, 0]);
});

test('the person\'s no, a question by Windows or a closed router: nothing stays open', async (t) => {
  const off = rig(t, { enabled: false });
  assert.deepEqual(await off.host.hold('pc-a', 'call-1', words('one')), { no: 'off' });
  const asks = rig(t, { firewall: false });
  assert.deepEqual(await asks.host.offer(), { no: 'firewall' });
  assert.deepEqual(await asks.host.hold('pc-a', 'call-1', words('one')), { no: 'firewall' });
  assert.deepEqual([off.seen.processes, asks.seen.processes], [0, 0]);

  const closed = rig(t, { router: false });
  assert.deepEqual(await closed.host.hold('pc-a', 'call-1', words('one')), { no: 'unreachable' });
  assert.deepEqual([closed.seen.stopped, closed.host.running], [1, 0]);
  assert.deepEqual(await closed.host.hold('pc-a', 'call-1', words('one')), { no: 'unreachable' });
  assert.equal(closed.seen.processes, 1, 'it does not try again at every ask');
  closed.state.now += 11 * 60_000;
  await closed.host.hold('pc-a', 'call-1', words('one'));
  assert.equal(closed.seen.processes, 2);

  const later = rig(t);
  place(await later.host.hold('pc-a', 'call-1', words('one')));
  later.state.enabled = false; // switched off in the middle of a meeting
  assert.deepEqual(await later.host.hold('pc-a', 'call-1', words('one')), { no: 'off' });
  assert.deepEqual([later.seen.stopped, later.seen.mapped.size], [1, 0]);
});

test('a carrier\'s shared address in front of the router counts as closed', async (t) => {
  for (const router of ['100.64.3.4', '10.0.0.1', '192.168.0.1', '169.254.1.1']) {
    const { host, seen } = rig(t, { router: false });
    assert.deepEqual(await host.hold('pc-a', 'call-1', words('one')), { no: 'unreachable' }, router);
    assert.equal(seen.mapped.size, 0);
  }
});

test('as the app opens it, with this PC\'s own network cards: behind a home router it finds its address there', async (t) => {
  t.mock.method(os, 'networkInterfaces', () => ({ Loopback: [{ ...interfaceOf('127.0.0.1', 'IPv4'), internal: true }], WLAN: [interfaceOf(LAN, 'IPv4')] }));
  const { host, seen } = rig(t, { asInApp: true });
  const at = place(await host.hold('pc-a', 'call-1', words('one')));
  assert.deepEqual(at.outside, ['turn:93.184.216.34:47815?transport=udp', 'turn:93.184.216.34:47815?transport=tcp']);
  assert.deepEqual(seen.opened, [[LAN]]);
});

test('IPv6 beside IPv4, and a server with an address of its own asks no router', async (t) => {
  const six = rig(t, { six: true });
  const at = place(await six.host.hold('pc-a', 'call-1', words('one')));
  assert.deepEqual(at.outside.map((url) => url.replace(/\?.*/, '')), ['turn:93.184.216.34:47815', 'turn:93.184.216.34:47815', `turn:[${SIX}]:47815`, `turn:[${SIX}]:47815`]);
  assert.deepEqual(six.seen.opened, [[LAN, SIX]], 'it listens on exactly these');

  const server = rig(t, { own: '93.184.216.99', router: false });
  const own = place(await server.host.hold('pc-a', 'call-1', words('one')));
  assert.deepEqual(own.outside, ['turn:93.184.216.99:47815?transport=udp', 'turn:93.184.216.99:47815?transport=tcp']);
  assert.equal(server.seen.asked, 0);
});

test('logins: no guess at another meeting\'s, none too many, and only so many meetings of one PC', async (t) => {
  const { host, seen } = rig(t);
  place(await host.hold('pc-a', 'call-1', words('one')));
  assert.deepEqual(await host.hold('pc-b', 'call-9', words('one')), { no: 'bad' }, 'a name of another meeting');
  assert.deepEqual(await host.hold('pc-b', 'call-9', words('many', 49)), { no: 'bad' });
  assert.deepEqual(await host.hold('pc-b', 'call-9', []), { no: 'bad' });
  assert.deepEqual(await host.hold('pc-b', 'call 9\n', words('x')), { no: 'bad' });
  assert.deepEqual(await host.hold('pc-b', 'call-9', [{ name: 'short', word: 'x' }]), { no: 'bad' });
  assert.equal(seen.holds.length, 1, 'nothing of it reached the relay');
  for (const call of ['call-2', 'call-3', 'call-4']) place(await host.hold('pc-a', call, words(call)));
  assert.deepEqual(await host.hold('pc-a', 'call-5', words('five')), { no: 'full' });
  place(await host.hold('pc-b', 'call-5', words('five')));
});

test('the process dies: it comes back with the same logins; ending a meeting still ends it', async (t) => {
  const { host, seen } = rig(t);
  place(await host.hold('pc-a', 'call-1', words('one', 2)));
  seen.events[0].ended?.();
  await settle();
  assert.equal(seen.processes, 2);
  assert.deepEqual(seen.holds.at(-1), { meeting: 'pc-a|call-1', words: words('one', 2) });
  await host.end('pc-a', 'call-1');
  assert.equal(seen.mapped.size, 0);
});

test('proven is a PC somebody from outside came in to, in the network it is in now', async (t) => {
  const { host, seen, state } = rig(t, { six: true });
  assert.equal(place(await host.hold('pc-a', 'call-1', words('one'))).proven, false);
  const { used } = seen.events[0];
  for (const near of [LAN, '192.168.178.30', '93.184.216.34', SIX, '2003:db:1:2::99', '100.70.1.1']) used?.('one-login-0', near, false);
  assert.equal(state.proof, undefined, 'somebody at home, or through the router and back, proves nothing');
  used?.('one-login-0', '80.110.1.2', false);
  assert.equal(place(await host.hold('pc-a', 'call-1', words('one'))).proven, true);
  await host.end('pc-a', 'call-1');
  assert.deepEqual(await host.offer(), { proven: true, mapped: false });
  state.lan = '192.168.178.77';
  assert.deepEqual(await host.offer(), { proven: false, mapped: false }, 'another network');
});

test('another address in the middle of a meeting: the relay moves there, with new mappings', async (t) => {
  const { host, seen, state } = rig(t);
  place(await host.hold('pc-a', 'call-1', words('one')));
  await host.networkChanged();
  assert.equal(seen.opened.length, 1, 'nothing changed');
  state.lan = '192.168.178.44';
  await host.networkChanged();
  assert.deepEqual(seen.opened.at(-1), ['192.168.178.44']);
  assert.deepEqual(place(await host.hold('pc-a', 'call-1', words('one'))).inside, ['turn:192.168.178.44:47815?transport=udp', 'turn:192.168.178.44:47815?transport=tcp']);
  assert.deepEqual([...seen.mapped].sort(), ['TCP', 'UDP']);
});

const room = (n: number): string => n.toString(16).padStart(32, '0');

test('links: two logins and 16 bytes of room, 8 of one device, 64 in all, and none of it takes a meeting its place', async (t) => {
  const { host, seen } = rig(t);
  const link = (by: string, n: number) => host.hold(by, room(n), words(`link-${n}`, 2), true);
  for (const bad of [host.hold('dev-a', room(1), words('link-1'), true), host.hold('dev-a', room(1), words('link-1', 3), true), host.hold('dev-a', 'call-1', words('link-1', 2), true)]) assert.deepEqual(await bad, { no: 'bad' });
  for (let n = 0; n < 8; n++) place(await link('dev-0', n));
  assert.deepEqual(await link('dev-0', 8), { no: 'full' }, 'the ninth of one device');
  place(await link('dev-0', 7)); // renewed
  for (let n = 8; n < 64; n++) place(await link(`dev-${Math.floor(n / 8)}`, n));
  assert.deepEqual(await link('dev-9', 64), { no: 'full' }, 'the 65th');
  assert.deepEqual(await host.hold('dev-9', 'call-1', words('link-3', 1)), { no: 'bad' }, 'the login of a link is no meeting\'s');
  for (let n = 0; n < 8; n++) place(await host.hold(`pc-${n}`, 'call-1', words(`meeting-${n}`)));
  assert.deepEqual([host.running, host.linked, seen.processes], [8, 64, 1]);
  await host.end('dev-0', room(0));
  place(await link('dev-0', 64));
});

test('a link nobody renews ends after ten minutes, and its logins with it', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { host, seen, state } = rig(t);
  const pass = async (minutes: number) => { state.now += minutes * 60_000; t.mock.timers.tick(15_000); await settle(); return host.linked; };
  place(await host.hold('dev-a', room(1), words('link', 2), true));
  assert.equal(await pass(9), 1);
  place(await host.hold('dev-a', room(1), words('link', 2), true));
  assert.equal(await pass(9), 1, 'renewed');
  assert.equal(await pass(1), 0);
  assert.deepEqual(seen.holds.at(-1), { meeting: `dev-a|${room(1)}`, words: [] });
});

test('kept open: from the start and between the rooms, until the person switches it off, and again when it is on', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { host, seen, state } = rig(t);
  const beat = async () => { t.mock.timers.tick(15_000); await settle(); return [seen.processes - seen.stopped, seen.mapped.size]; };
  await host.keepOpen();
  assert.deepEqual([seen.processes, seen.mapped.size], [1, 2]);
  place(await host.hold('pc-a', 'call-1', words('one')));
  await host.end('pc-a', 'call-1');
  assert.deepEqual(await beat(), [1, 2], 'the end of a meeting leaves it open');
  place(await host.hold('dev-a', room(1), words('link', 2), true));
  state.enabled = false;
  assert.deepEqual([await beat(), host.linked], [[0, 0], 0]);
  state.enabled = true;
  assert.deepEqual(await beat(), [1, 2]);
  await host.stop();
  assert.deepEqual(await beat(), [0, 0]);
});

test('nobody may need it: no router is asked and nothing listens, until a device is linked or a meeting waits for guests', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { host, seen, state } = rig(t, { wanted: false });
  const beat = async () => { t.mock.timers.tick(15_000); await settle(); return [seen.processes - seen.stopped, seen.mapped.size]; };
  await host.keepOpen();
  await beat();
  await host.networkChanged();
  await host.look();
  assert.deepEqual([seen.processes, seen.asked], [0, 0], 'a PC on its own, however long it runs');
  state.wanted = true;
  await host.look();
  assert.deepEqual([seen.processes, seen.mapped.size], [1, 2], 'the first device is linked: now, without a restart');
  state.wanted = false;
  await host.look();
  assert.deepEqual([seen.stopped, seen.mapped.size], [1, 0], 'the last one is removed: the router\'s mappings are taken back');
  state.wanted = true;
  assert.deepEqual(await beat(), [1, 2], 'linked again, seen at the next beat at the latest');
  state.wanted = false;
  assert.deepEqual(await beat(), [0, 0]);
  place(await host.hold('pc-a', 'call-1', words('one')));
  assert.deepEqual(await beat(), [1, 2], 'a room opens it in any case');
  await host.end('pc-a', 'call-1');
  assert.deepEqual(await beat(), [0, 0], 'and its end closes it');
});

test('a closed router while a device is linked: the next device asks it again at once', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { host, seen, state } = rig(t, { router: false });
  await host.keepOpen();
  state.wanted = false;
  await host.look();
  state.router = '93.184.216.34';
  state.wanted = true;
  await host.look();
  assert.deepEqual([seen.processes, seen.stopped, seen.mapped.size], [2, 1, 2]);
});

test('kept open: a firewall rule made after the first look opens the port ten minutes later, not an hour', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { host, seen, state } = rig(t, { firewall: false });
  const beat = async (ms: number) => { state.now += ms; t.mock.timers.tick(15_000); await settle(); return [seen.processes, seen.mapped.size]; };
  await host.keepOpen();
  assert.deepEqual([seen.processes, seen.asked], [0, 0], 'nothing where Windows would ask');
  state.firewall = true; // the person answered Windows' question at the peer listener
  assert.deepEqual(await beat(9 * 60_000), [0, 0]);
  assert.deepEqual(await beat(60_000), [1, 2]);
});

test('kept open is only what can be reached: a closed router is asked again after an hour or in another network', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { host, seen, state } = rig(t, { router: false });
  await host.keepOpen();
  assert.deepEqual([seen.processes, seen.stopped], [1, 1]);
  state.now += 59 * 60_000;
  t.mock.timers.tick(15_000);
  await settle();
  assert.equal(seen.processes, 1);
  state.now += 60_000;
  t.mock.timers.tick(15_000);
  await settle();
  assert.deepEqual([seen.processes, seen.stopped], [2, 2]);
  state.router = '93.184.216.34';
  await host.networkChanged();
  assert.deepEqual([seen.processes, seen.stopped, seen.mapped.size], [3, 2, 2]);
  const asks = rig(t, { firewall: false });
  await asks.host.keepOpen();
  assert.equal(asks.seen.processes, 0, 'nothing where Windows would ask');
});
