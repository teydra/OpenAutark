// When a router port for a joining device opens and closes (devices/rendezvous/join-door.ts), with a fake router: what the
// answer tells, how many stand at once, when none opens. The way through a router: test/native/rendezvous/join-door.test.ts.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DirectIntros } from '../../../src/runtime/devices/rendezvous/direct-intros.ts';
import { joinPortMap, JoinDoors, LEASE_S, type OpenJoinDoor } from '../../../src/runtime/devices/rendezvous/join-door.ts';
import { fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import type { Mapped, PortMapDeps } from '../../../src/runtime/http/portmap.ts';
import { silentLog } from '../devices/fakes.ts';
import { key } from '../person/people.ts';

const OUTSIDE = '203.0.113.9';
const sdp = (stun = OUTSIDE) => ['v=0', 'a=candidate:0aa 1 udp 2116026367 192.168.1.37 5001 typ host',
  `a=candidate:0bb 1 udp 1679818751 ${stun} 40000 typ srflx raddr 192.168.1.37 rport 5001`, 'a=end-of-candidates', ''].join('\r\n');
const lines = (text: string) => text.split('\r\n').filter((line) => line.includes('typ srflx'));
const soon = () => new Promise((resolve) => { setImmediate(resolve); });

function stage({ on = (): boolean => true, answer = (port: number): Promise<string | undefined> => Promise.resolve(`http://${OUTSIDE}:${port + 1000}`) } = {}) {
  const open = new Set<number>(), asked: number[] = [], logged: string[] = [];
  let at = 1_000_000;
  const log = { ...silentLog, info: (text: string, data?: unknown) => { logged.push(`${text} ${JSON.stringify(data)}`); } } as Logger;
  const map = async (port: number): Promise<Mapped | undefined> => {
    asked.push(port);
    const url = await answer(port);
    if (!url) return undefined;
    open.add(port);
    return { url, via: 'upnp', lease: LEASE_S, remove: async () => { open.delete(port); } };
  };
  const doors = new JoinDoors({ log, on, map: { map }, now: () => at, waitMs: 20 });
  /** One try: its door, and its own addresses as werift says them. */
  const attempt = (port: number) => {
    let say: (candidate: { candidate: string }) => void = () => undefined;
    const door = doors.open({ onIceCandidate: { subscribe: (hear: typeof say) => { say = hear; } } } as unknown as Parameters<OpenJoinDoor>[0]);
    say({ candidate: `candidate:0ff 1 udp 2116026367 fd7a:115c:a1e0::1 ${port + 7} typ host` });
    say({ candidate: `candidate:0aa 1 udp 2116026367 192.168.1.37 ${port} typ host` });
    say({ candidate: `candidate:0cc 1 udp 2116026367 172.18.0.1 ${port + 8} typ host` });
    return door;
  };
  return { attempt, open, asked, logged, later: (ms: number) => { at += ms; } };
}

test('the answer names the router port beside what STUN saw, for one IPv4 port of the try, and it closes with the try', async () => {
  const { attempt, open, asked, logged } = stage();
  const door = attempt(5001)!;
  const told = lines(await door.told(sdp()));
  assert.deepEqual(told, [`a=candidate:1bb 1 udp 1679818750 ${OUTSIDE} 6001 typ srflx raddr 192.168.1.37 rport 5001`, lines(sdp())[0]]);
  assert.deepEqual(asked, [5001]);
  assert.equal(open.size, 1);
  door.close();
  door.close();
  await soon();
  assert.equal(open.size, 0);
  assert.ok(logged.length && !logged.some((line) => /\d+\.\d+\.\d+\.\d+/.test(line)), 'no address in the log');
});

test('the router gets a UDP port with a lease of two minutes, so that a crash leaves none open', async () => {
  const sent: string[] = [];
  const map = joinPortMap(() => silentLog, { service: { type: 'urn:schemas-upnp-org:service:WANIPConnection:1', control: 'http://192.168.1.1:5000/ctl' } });
  Object.assign((map as unknown as { deps: PortMapDeps }).deps, {
    routes: async () => ['192.168.1.1'],
    interfaces: () => ({ wifi: [{ address: '192.168.1.37', netmask: '255.255.255.0', family: 'IPv4', internal: false }] }),
    fetch: async (_url: string, init: { body: string }) => { sent.push(init.body); return new Response(`<NewExternalIPAddress>${OUTSIDE}</NewExternalIPAddress>`); },
  });
  assert.equal((await map.map(5001))?.lease, 120);
  assert.match(sent[1], /<NewProtocol>UDP<.*<NewLeaseDuration>120</s);
});

test('a router whose address is not the one the internet sees (a VPN on this PC): nothing is told, the port closes', async () => {
  const { attempt, open, logged } = stage();
  const own = sdp('198.51.100.7');
  assert.equal(await attempt(5001)!.told(own), own);
  await soon();
  assert.equal(open.size, 0);
  assert.match(logged.join(), /another address/);
});

test('two ports at most: a third try takes the place of the oldest', async () => {
  const { attempt, open } = stage();
  for (const port of [5001, 5101, 5201]) await attempt(port)!.told(sdp());
  await soon();
  assert.deepEqual([...open], [5101, 5201]);
});

test('a router that opens none is left alone for a minute', async () => {
  const { attempt, asked, later } = stage({ answer: async () => undefined });
  assert.equal(await attempt(5001)!.told(sdp()), sdp());
  assert.equal(attempt(5101), undefined);
  later(60_000);
  assert.ok(attempt(5201));
  await soon();
  assert.deepEqual(asked, [5001, 5201]);
});

test('a slow router holds the answer up only briefly; its port still serves the try, and closes if the try is over', async () => {
  const answers: Array<(url: string) => void> = [];
  const { attempt, open } = stage({ answer: () => new Promise((resolve) => { answers.push(resolve); }) });
  const [stands, over] = [attempt(5001)!, attempt(5101)!];
  assert.equal(await stands.told(sdp()), sdp());
  await over.told(sdp());
  over.close();
  answers[0](`http://${OUTSIDE}:6001`);
  answers[1](`http://${OUTSIDE}:6101`);
  await soon();
  await soon();
  assert.deepEqual([...open], [5001]);
  stands.close();
  await soon();
  assert.equal(open.size, 0);
});

test('no port while other devices may not reach this PC', () => {
  let on = false;
  const { attempt } = stage({ on: () => on });
  assert.equal(attempt(5001), undefined);
  on = true;
  const door = attempt(5001);
  assert.ok(door);
  door.close();
});

test('only a device this PC does not know gets one', () => {
  const door: OpenJoinDoor = () => undefined;
  const friend = key('door friend'), stranger = key('door stranger');
  const fp = (each: typeof friend) => fingerprintOf(Buffer.from(each.pub, 'base64url'));
  const intros = new DirectIntros({
    client: { log: silentLog, door }, ready: () => true, findable: () => true, known: (from: string) => (from === fp(friend) ? friend.pub : undefined),
  } as unknown as ConstructorParameters<typeof DirectIntros>[0]);
  const given: unknown[] = [];
  (intros as unknown as { rtc: unknown }).rtc = { answer: (_from: string, side: { door?: OpenJoinDoor }) => given.push(side.door), stop: () => undefined };
  for (const each of [friend, stranger]) intros.offer({ from: fp(each), pub: each.pub, sdp: 'v=0' } as unknown as Parameters<DirectIntros['offer']>[0], () => true);
  assert.deepEqual(given, [undefined, door]);
});
