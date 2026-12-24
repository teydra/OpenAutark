// A link on the meeting server's tunnel moves to a direct way (src/runtime/devices/mesh-direct.ts, 16.1.4). The rig of the
// mesh tests with a tunnel beside it (`onTunnel`): "home" can be dialed, "away" cannot (carrier NAT), so a link home dials
// comes up over the tunnel, and only away's own dial can end that. Timers are fired by hand, up to a wait; the clocks stand
// still unless a test moves them. `older`: a PC from before this, with the rule it had for two links.
// Owns: these assertions and the tunnel stand-in. Never: a network or a real relay (test/unit/rendezvous has that one).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectSecure, type SecureChannel, type SocketLike } from '../../../src/runtime/devices/channel.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { Signer } from '../../../src/shared/link/index.ts';
import { DRAIN_MS, GRACE_MS, HELD_MS, QUIET_MS, SPACE_MS, type DirectLink, type MeshDirect } from '../../../src/runtime/devices/mesh-direct.ts';
import { waysTo } from '../../../src/runtime/devices/reach.ts';
import type { DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { LINK_DROPPED, type RpcPeer } from '../../../src/runtime/devices/rpc-peer.ts';
import { idOf, linkedBoth, linkedPair, nodes, settle, statusOf, tunnelTo, until, waiting, type Node } from './mesh-nodes.ts';

/** What the mesh keeps to itself and these tests look at, replace or play. */
interface Inner {
  links: Map<string, DirectLink>;
  direct: MeshDirect;
  signer(): Signer;
  peerOf(deviceId: string, channel: SecureChannel): RpcPeer;
  attach(deviceId: string, peer: RpcPeer, dialer: string, via?: string): RpcPeer;
}
const inner = (node: Node) => node.mesh as unknown as Inner;
const linkOf = (node: Node, other: Node) => inner(node).links.get(idOf(other))!;
const viaOf = (node: Node, other: Node) => node.mesh.list().find((device) => device.id === idOf(other))?.via;
const viasOf = (home: Node, away: Node) => [viaOf(home, away), viaOf(away, home)];
/** How often `node` told its windows that `other` is offline. */
const offlines = (node: Node, other: Node) => node.events.filter(({ event, data }) => event === 'device.upserted' && (data as Device).id === idOf(other) && (data as Device).status === 'offline').length;

type Line = { level: string; text: string; fields: Record<string, unknown> };
function recordingLog(): { log: Logger; lines: Line[]; of(text: string, about: Node): Line[] } {
  const lines: Line[] = [];
  const at = (level: string) => (text: string, fields?: unknown) => { lines.push({ level, text, fields: (fields ?? {}) as Line['fields'] }); };
  return {
    log: { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } as Logger, lines,
    of: (text, about) => lines.filter((line) => line.text === text && line.fields.deviceId === idOf(about)),
  };
}

/** Every way between the two but `home`'s own address is the tunnel; returns the tunnels opened so far (their dialer's ends). */
function tunnelBetween(home: Node, away: Node): SocketLike[] {
  const opened: SocketLike[] = [];
  const to = (other: Node) => async () => { const mine = tunnelTo(other); opened.push(mine); return mine; };
  home.mesh.setMeeting({ addresses: () => [], tunnel: to(away) });
  away.mesh.setMeeting({ addresses: () => [], tunnel: to(home) });
  return opened;
}

/** The two PCs stored with each other, `away` out of reach, linked by `home`'s dial over the tunnel. */
async function onTunnel(options: { log?: Logger; homeIs?: 'low' | 'high'; dialer?: 'home' | 'away' } = {}) {
  const { low, high } = await linkedPair({ connectOnPair: false, log: options.log });
  const [home, away] = options.homeIs === 'high' ? [high, low] : [low, high];
  away.down = true;
  home.down = options.dialer === 'away'; // away's dial home fails this once, so it takes the tunnel too
  const opened = tunnelBetween(home, away);
  await (options.dialer === 'away' ? away.mesh.connect(idOf(home)) : home.mesh.connect(idOf(away)));
  await until(() => linkedBoth(home, away), 'the link over the tunnel');
  await settle();
  home.down = false;
  return { home, away, opened };
}

/** The tries due within 5 s, up to `rounds` times, until both links are direct. */
async function moves(home: Node, away: Node, rounds = 3): Promise<void> {
  for (let i = 0; i < rounds && viasOf(home, away).join() !== 'direct,direct'; i++) { away.timers.fire(5_000); home.timers.fire(5_000); await settle(); }
}

/** Both PCs use the two ends of one and the same link, and nothing is left beside it: its end is heard on the other side. */
async function oneLink(x: Node, y: Node): Promise<void> {
  x.timers.fire(GRACE_MS); y.timers.fire(GRACE_MS);
  await settle();
  const [mine, theirs] = [linkOf(x, y).peer, linkOf(y, x).peer];
  const beside = (node: Node, other: Node) => (inner(node).direct as unknown as { spares?: Map<string, Map<RpcPeer, unknown>> }).spares?.get(idOf(other))?.size ?? 0;
  assert.deepEqual([beside(x, y), beside(y, x)], [0, 0], 'nothing is held beside the link');
  mine.channel.close();
  await settle();
  assert.equal(theirs.channel.closed, true, 'both used the same link');
}

/** A PC from before mesh-direct.ts: it never looks for a direct way, and of two links the loser closes, whatever way they came over. */
function older(node: Node): void {
  inner(node).direct.clear();
  const me = idOf(node);
  const meet = (deviceId: string, current: DirectLink, next: DirectLink): boolean => {
    const smaller = me < deviceId ? me : deviceId;
    if (current.dialer === smaller && next.dialer !== smaller && next.at - current.at < 10_000 && !current.raced) { current.raced = true; next.peer.channel.close(); return false; }
    current.peer.channel.close();
    return true;
  };
  inner(node).direct = { meet, attached() {}, soon() {}, fallBack: () => false, end() {}, clear() {} } as unknown as MeshDirect;
}

/** A tunnel from `from` arrives although a link is up (it was dialed before, or that PC lost its end). */
async function tunnelArrives(from: Node, to: Node): Promise<void> {
  const channel = await connectSecure(tunnelTo(to), inner(from).signer(), to.identity.fingerprint);
  inner(from).attach(idOf(to), inner(from).peerOf(idOf(to), channel), idOf(from), 'tunnel');
  await settle();
}

test('16.1.4: a link that came up over the tunnel moves to the direct way the other PC has, by itself and within seconds', async () => {
  for (const homeIs of ['low', 'high'] as const) {
    const { home, away } = await onTunnel({ homeIs });
    assert.deepEqual(viasOf(home, away), ['tunnel', 'tunnel'], 'home cannot dial away: the link starts on the tunnel');
    await moves(home, away);
    assert.deepEqual(viasOf(home, away), ['direct', 'direct'], `home has the ${homeIs} id`);
    assert.deepEqual([statusOf(home, away), statusOf(away, home)], ['online', 'online']);
    assert.deepEqual([offlines(home, away), offlines(away, home)], [0, 0], 'nobody saw the other go');
    assert.deepEqual(await home.mesh.call(idOf(away), 'device.caps', null), away.mesh.self().caps);
    await oneLink(home, away);
  }
});

test('16.1.4: the move cuts no call: one that runs ends on the tunnel, new ones take the direct link, then the tunnel closes', async () => {
  const { home, away } = await onTunnel();
  const job = waiting(away, 'test.slow');
  const running = home.mesh.call(idOf(away), 'test.slow', null);
  await until(() => job.seen, 'the call');
  const tunnels = [linkOf(home, away).peer, linkOf(away, home).peer];
  away.timers.fire(1_000);
  await until(() => away.timers.delays.includes(QUIET_MS), 'the opened direct way');
  assert.equal(viaOf(away, home), 'tunnel', 'it waits a moment for the call to end');
  away.timers.fire(QUIET_MS);
  await until(() => viasOf(home, away).join() === 'direct,direct', 'the move');
  assert.deepEqual(await home.mesh.call(idOf(away), 'device.caps', null), away.mesh.self().caps);
  await settle();
  home.timers.fire(GRACE_MS); away.timers.fire(GRACE_MS);
  await settle();
  assert.deepEqual(tunnels.map((peer) => [peer.channel.closed, peer.idle()]), [[false, false], [false, false]], 'the tunnel stays for the call');
  assert.equal(job.signal?.aborted, false);
  job.finish();
  assert.deepEqual(await running, { ok: true });
  await until(() => tunnels.every((peer) => peer.channel.closed), 'the end of the tunnel');
  await settle();
  assert.deepEqual(viasOf(home, away), ['direct', 'direct']);
  assert.deepEqual([offlines(home, away), offlines(away, home)], [0, 0]);
  assert.deepEqual([home.timers.count(), away.timers.count()], [0, 0], 'nothing is left to fire');
});

test('16.1.4: after a move the bytes count as direct on both sides, and the tunnel counts no more', async () => {
  const { home, away } = await onTunnel();
  await moves(home, away);
  for (const node of [home, away]) node.timers.fire(GRACE_MS);
  await settle();
  const bytes = (way?: { out: number; in: number }) => (way ? way.out + way.in : 0);
  const counted = () => [home, away].map((node) => { const { ways } = node.traffic.today()[0]!; return { tunnel: bytes(ways.tunnel), direct: bytes(ways.direct) }; });
  const before = counted();
  await home.mesh.call(idOf(away), 'device.caps', null);
  for (const [i, now] of counted().entries()) {
    assert.equal(now.tunnel, before[i]!.tunnel, 'nothing more under the tunnel');
    assert.ok(now.direct > before[i]!.direct, 'the call counts as direct');
  }
});

test('16.1.4: a call that never ends does not hold the tunnel for ever', async () => {
  const { home, away } = await onTunnel();
  const job = waiting(away, 'test.endless');
  const running = home.mesh.call(idOf(away), 'test.endless', null).catch((error: Error) => error.message);
  await until(() => job.seen, 'the call');
  away.timers.fire(1_000);
  await until(() => away.timers.delays.includes(QUIET_MS), 'the opened direct way');
  away.timers.fire(QUIET_MS);
  await until(() => viasOf(home, away).join() === 'direct,direct', 'the move');
  await settle();
  home.timers.fire(DRAIN_MS);
  assert.equal(await running, LINK_DROPPED);
  assert.deepEqual(viasOf(home, away), ['direct', 'direct']);
  job.finish();
});

test('16.1.4: a try that fails changes nothing, tells nobody and comes back after ever longer pauses', async () => {
  const record = recordingLog();
  const { home, away } = await onTunnel({ log: record.log });
  home.down = true;
  const [peer, told] = [linkOf(away, home).peer, away.events.length];
  for (let i = 0; i < 11; i++) { away.clock.advance(away.timers.delays.at(-1)!); away.timers.fire(); await settle(); }
  assert.deepEqual(away.timers.delays, [1_000, 5_000, 5_000, 8_000, 16_000, 32_000, 64_000, 128_000, 256_000, 300_000, 300_000, 300_000]);
  assert.equal(linkOf(away, home).peer, peer);
  assert.equal(peer.channel.closed, false);
  assert.equal(away.events.length, told, 'no window hears of it');
  const tries = record.of('peer direct try', home);
  assert.equal(tries.length, 11);
  assert.deepEqual([tries[0]!.level, tries[0]!.fields.result, tries[0]!.fields.tried], ['info', 'not linked', 'home: failed, webrtc: not now']);
  assert.equal(record.of('peer link moved', home).length, 0);
});

test('16.1.4: new addresses from the other PC start the tries over, and one of them carries the link', async () => {
  const { home, away } = await onTunnel();
  home.down = true;
  for (let i = 0; i < 10; i++) { away.clock.advance(away.timers.delays.at(-1)!); away.timers.fire(); await settle(); }
  away.clock.advance(60_000);
  const fresh: unknown[] = [];
  away.mesh.setMeeting({ addresses: () => [], tunnel: () => undefined, fresh: (device) => { fresh.push(device?.id); } });
  home.down = false;
  nodes.set('http://10.0.0.9:47811', home);
  home.mesh.updateSelf({ addresses: ['http://10.0.0.9:47811'] });
  await until(() => fresh.length > 0, 'the new addresses');
  assert.ok(away.timers.delays.at(-1)! <= 2_000, `the next try comes at once, not after the ${away.timers.delays.at(-2)} ms of the last pause`);
  assert.deepEqual(fresh, [idOf(home)], 'its WebRTC way may be tried again too');
  await moves(home, away);
  assert.deepEqual(viasOf(home, away), ['direct', 'direct']);
});

test('16.1.4: a changed network (reconnect: also resume, unlock, "online") starts the tries over without cutting the tunnel, never closer than 5 s', async () => {
  const record = recordingLog();
  const { home, away } = await onTunnel({ log: record.log });
  home.down = true;
  for (let i = 0; i < 10; i++) { away.clock.advance(away.timers.delays.at(-1)!); away.timers.fire(); await settle(); }
  away.clock.advance(60_000);
  const { peer } = linkOf(away, home), { delays } = away.timers, tries = () => record.of('peer direct try', home).length;
  let fresh = 0;
  away.mesh.setMeeting({ addresses: () => [], tunnel: () => undefined, fresh: (device) => { assert.equal(device, undefined); fresh++; } });
  away.mesh.reconnect();
  assert.deepEqual([away.timers.count(), fresh], [1, 1]);
  assert.ok(delays.at(-1)! <= 2_000, 'the next try comes at once');
  // a storm of events for a minute: the clock and the timers run second by second
  const [before, startedAt]: [number, number[]] = [tries(), []];
  let armed = delays.length, due = away.clock.now() + delays.at(-1)!;
  for (let second = 0; second < 60; second++) {
    away.clock.advance(1_000);
    if (away.clock.now() >= due) { due = Infinity; startedAt.push(away.clock.now()); away.timers.fire(); await settle(); }
    away.mesh.reconnect();
    if (delays.length > armed) { armed = delays.length; due = away.clock.now() + delays.at(-1)!; }
  }
  assert.equal(tries() - before, startedAt.length);
  assert.ok(startedAt.length >= 10, `the events do not push the next try away (${startedAt.length} in a minute)`);
  assert.ok(startedAt.every((at, i) => i === 0 || at - startedAt[i - 1]! >= SPACE_MS), 'nor do they bring it closer');
  assert.equal(linkOf(away, home).peer, peer, 'the tunnel is still the link');
  assert.equal(peer.channel.closed, false);
  // the network is back: the next event moves it
  home.down = false;
  away.mesh.reconnect();
  await moves(home, away);
  assert.deepEqual(viasOf(home, away), ['direct', 'direct']);
});

test('16.1.4: a PC that comes online at the meeting server while its link is on the tunnel is tried again at once', async () => {
  const { home, away } = await onTunnel();
  home.down = true;
  for (let i = 0; i < 10; i++) { away.clock.advance(away.timers.delays.at(-1)!); away.timers.fire(); await settle(); }
  away.clock.advance(60_000);
  away.mesh.cameOnline(idOf(home), true);
  assert.ok(away.timers.delays.at(-1)! <= 2_000);
  assert.equal(away.timers.count(), 1);
});

test('16.1.4: a tunnel never takes the place of a direct link that answers', async () => {
  for (const from of ['a', 'b'] as const) {
    const pair = await linkedPair();
    const [x, y] = from === 'a' ? [pair.a, pair.b] : [pair.b, pair.a];
    const before = [linkOf(x, y).peer, linkOf(y, x).peer];
    await tunnelArrives(x, y);
    assert.deepEqual([linkOf(x, y).peer === before[0], linkOf(y, x).peer === before[1]], [true, true]);
    assert.deepEqual(viasOf(x, y), ['direct', 'direct']);
    assert.deepEqual([offlines(x, y), offlines(y, x)], [0, 0]);
    await oneLink(x, y);
  }
});

test('16.1.4: a tunnel takes over from a direct link that is dead, and nobody goes offline here', async () => {
  const { a, b } = await linkedPair();
  a.down = b.down = true;
  tunnelBetween(a, b);
  const { peer } = linkOf(b, a), ask = peer.call.bind(peer);
  peer.call = (method, params, options) => (method === 'ping' ? Promise.reject(new Error('no answer')) : ask(method, params, options)); // its 10 s without an answer are over
  b.cut!(); // a's end closes, b (its dialer) never hears
  await settle();
  assert.deepEqual([statusOf(a, b), statusOf(b, a)], ['offline', 'online']);
  a.timers.fire(10_000); // a's retry finds only the tunnel
  await until(() => viaOf(a, b) === 'tunnel' && viaOf(b, a) === 'tunnel', 'the tunnel on both sides');
  await settle();
  assert.equal(offlines(b, a), 0);
  assert.equal(peer.channel.closed, true, 'the dead one is gone');
  assert.deepEqual(await b.mesh.call(idOf(a), 'device.caps', null), a.mesh.self().caps);
  await oneLink(a, b);
});

test('16.1.4: both PCs dial directly at the same moment: one link stays, the same on both sides', async () => {
  for (const homeIs of ['low', 'high'] as const) {
    const { home, away } = await onTunnel({ homeIs });
    away.down = false;
    home.timers.fire(5_000); away.timers.fire(5_000); // together
    await settle();
    await moves(home, away);
    assert.deepEqual([...viasOf(home, away), linkedBoth(home, away)], ['direct', 'direct', true]);
    await oneLink(home, away);
  }
});

test('16.1.4: an older version on the other side: the newer one moves the link alone, whoever dialed the tunnel and has the smaller id', async () => {
  for (const homeIs of ['low', 'high'] as const) {
    for (const dialer of ['home', 'away'] as const) {
      const { home, away } = await onTunnel({ homeIs, dialer });
      older(home);
      await moves(home, away, 4);
      assert.deepEqual(viasOf(home, away), ['direct', 'direct'], `home: ${homeIs} id, ${dialer} dialed the tunnel`);
      assert.deepEqual([statusOf(home, away), statusOf(away, home), offlines(away, home)], ['online', 'online', 0]);
      assert.deepEqual(await away.mesh.call(idOf(home), 'device.caps', null), home.mesh.self().caps);
      await oneLink(home, away);
    }
  }
});

test('16.1.4: an older version that brings a tunnel although the direct link lives: both end on one link, and the newer side moves it back', async () => {
  for (const oldIs of ['low', 'high'] as const) {
    const { low, high } = await linkedPair();
    const [old, fresh] = oldIs === 'low' ? [low, high] : [high, low];
    tunnelBetween(old, fresh);
    older(old);
    await tunnelArrives(old, fresh);
    assert.deepEqual([linkedBoth(old, fresh), ...viasOf(old, fresh)], [true, 'tunnel', 'tunnel'], 'the older one closed the direct link: both are on the tunnel');
    await moves(old, fresh, 4);
    assert.deepEqual(viasOf(old, fresh), ['direct', 'direct'], `the older has the ${oldIs} id`);
    await oneLink(old, fresh);
  }
});

test('16.1.4: a direct link that keeps breaking falls back to the tunnel without an offline between, and each time the next try waits longer', async () => {
  const { home, away } = await onTunnel();
  const pauses: number[] = [];
  for (const livedMs of [0, 0, 0, HELD_MS]) {
    away.timers.fire(8_000);
    await until(() => viasOf(home, away).join() === 'direct,direct', 'the move');
    await settle();
    away.clock.advance(livedMs);
    linkOf(away, home).peer.channel.close();
    await settle();
    assert.deepEqual(viasOf(home, away), ['tunnel', 'tunnel']);
    pauses.push(away.timers.delays.at(-1)!);
  }
  assert.deepEqual(pauses, [5_000, 5_000, 8_000, 1_000], 'one that held is no flap: the next try comes at once again');
  assert.deepEqual([offlines(home, away), offlines(away, home)], [0, 0]);
});

test('16.1.4: a removed PC, or a mesh that closes, leaves no held link and no timer behind', async () => {
  const first = await onTunnel();
  first.away.mesh.revoke(idOf(first.home));
  await settle();
  assert.equal(first.away.timers.count(), 0, 'no try to a PC that is gone');

  const { home, away } = await onTunnel();
  await moves(home, away);
  const held = [...(inner(away).direct as unknown as { spares: Map<string, Map<RpcPeer, unknown>> }).spares.get(idOf(home))!.keys()];
  assert.deepEqual(held.map((peer) => peer.channel.closed), [false], 'the tunnel stays a moment beside the new link');
  away.mesh.close();
  await settle();
  assert.deepEqual([held[0]!.channel.closed, away.timers.count()], [true, 0]);
  assert.equal(linkedBoth(home, away), false);
  assert.equal(statusOf(home, away), 'offline');
});

test('16.1.4: the log has one line for a try and one for the move on each side, with ways, reasons and times, never an address', async () => {
  const record = recordingLog();
  const { home, away } = await onTunnel({ log: record.log });
  away.clock.advance(1_000); home.clock.advance(1_000);
  await moves(home, away);
  await oneLink(home, away);
  assert.deepEqual(record.of('peer direct try', home).map((line) => [line.level, line.fields]), [['info', { deviceId: idOf(home), result: 'linked', way: 'direct', tried: 'home: linked', ms: 0 }]]);
  for (const other of [home, away]) assert.deepEqual(record.of('peer link moved', other).map((line) => [line.level, line.fields]), [['info', { deviceId: idOf(other), from: 'tunnel', to: 'direct', afterMs: 1_000 }]]);
  assert.doesNotMatch(JSON.stringify(record.lines.filter((line) => line.text.startsWith('peer'))), /10\.0\.0|47811|http/);
});

test('16.1.4: each straight way that failed is named by its kind and a reason, not by its address', async () => {
  const errors: Record<string, Error> = {
    'http://192.168.1.5:47811': Object.assign(new Error('connect EHOSTUNREACH 192.168.1.5:47811'), { code: 'EHOSTUNREACH' }),
    'http://203.0.113.7:47811': new Error('Opening handshake has timed out'),
    'http://[2001:db8::7]:47811': new Error('Unexpected server response: 421'),
    'https://desk.example.org': new Error('something about desk.example.org'),
  };
  const row = { addresses: Object.keys(errors), fingerprint: 'fp' } as unknown as DeviceRecord;
  const ways = waysTo(row, [], (address) => Promise.reject(errors[address]!), { addresses: () => [], tunnel: () => undefined, rtc: () => Promise.reject(new Error('no direct path (timeout)')) }, false);
  assert.equal(ways.dialed(), false);
  for (const open of ways.routes) await assert.rejects(open());
  assert.equal(ways.dialed(), true);
  assert.equal(ways.tried(false), 'home: EHOSTUNREACH, router: timeout, ipv6: http 421, name: failed, webrtc: timeout');
  const none = waysTo({ addresses: [], fingerprint: 'fp' } as unknown as DeviceRecord, [], () => Promise.reject(new Error('never')), undefined, false);
  for (const open of none.routes) await assert.rejects(open());
  assert.deepEqual([none.dialed(), none.tried(false)], [false, 'webrtc: not now'], 'nothing to dial: only a debug line');
});
