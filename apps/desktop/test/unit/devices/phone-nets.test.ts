// 24.12.2026: the networks of a phone as its app sends them (devices/phone-nets.ts) and what a change of them does in the
// runtime inside (devices/net-change.ts): the lines are checked like any outside input, an address that left acts at once and
// once, one that only came and every IPv6 change act on nothing, and without a list nothing is ever cut.
// Owns: these assertions only. Never: a real interface, app or address (all from the ranges for documentation).

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { addressPrint, localGone, watchNetwork } from '../../../src/runtime/devices/net-change.ts';
import { addressOf, createPhoneNets, phoneNets, usePhoneNets, type PhoneNet } from '../../../src/runtime/devices/phone-nets.ts';
import { attend } from '../../../src/runtime/remote/attended.ts';
import { linkedBoth, linkedPair, settle, until } from './mesh-nodes.ts';

afterEach(() => usePhoneNets(undefined));

const wifi = { name: 'wlan0', kind: 'wifi', addresses: ['192.0.2.23/24'], gateway: '192.0.2.1' } as const;
const mobile = { name: 'rmnet0', kind: 'cellular', addresses: ['198.51.100.7/30', '2001:db8:1::7/64'] } as const;
const at = (localAddress: string) => ({ _socket: { localAddress } });

/** A phone's list in use, its watch with a check every minute (so only a line can act), and how often the block ran. */
function phone(every = 60_000) {
  const asked: number[] = [];
  const nets = createPhoneNets(() => { asked.push(1); });
  usePhoneNets(nets);
  const ran = { blocks: 0 };
  const stop = watchNetwork(() => { ran.blocks++; }, { every });
  return { nets, asked, ran, stop };
}

test('the lines of the app: a sound net comes through, a malformed one is left out and nothing throws', () => {
  const nets = createPhoneNets(() => undefined);
  assert.equal(nets.list(), undefined, 'none came yet');
  for (const no of [undefined, null, true, 'wlan0', 7, {}]) nets.take(no);
  assert.equal(nets.list(), undefined, 'what is no list changes nothing');
  nets.take([mobile, wifi]);
  assert.deepEqual(nets.list(), [
    { name: 'rmnet0', kind: 'cellular', addresses: ['198.51.100.7/30', '2001:db8:1::7/64'] },
    { name: 'wlan0', kind: 'wifi', addresses: ['192.0.2.23/24'], gateway: '192.0.2.1' },
  ], 'by name, whatever their order');
  nets.take([
    null, 7, 'x', [], {}, { ...wifi, name: '' }, { ...wifi, name: 'a b' }, { ...wifi, name: 'x'.repeat(33) }, { ...wifi, kind: 1 }, { ...wifi, addresses: '192.0.2.23/24' },
    { ...wifi, addresses: ['192.0.2.23'] }, { ...wifi, addresses: ['192.0.2.23/33'] }, { ...wifi, addresses: ['192.0.2.999/24'] }, { ...wifi, addresses: [23] }, { ...wifi, addresses: ['2001:db8::1/129'] },
    { ...wifi, addresses: ['fe80::1%wlan0/64'] }, { ...wifi, addresses: Array.from({ length: 65 }, (_, i) => `192.0.2.${i}/24`) },
    { name: 'tun7', kind: 'something new', addresses: ['203.0.113.5/32'], gateway: 'fe80::1%tun7' },
  ]);
  assert.deepEqual(nets.list(), [{ name: 'tun7', kind: 'other', addresses: ['203.0.113.5/32'] }], 'a kind this version does not know opens nothing; a gateway that is none is left out');
  nets.take([]);
  assert.deepEqual(nets.list(), []);
});

test('an address with its prefix, written as the sockets of this runtime write it', async (t) => {
  assert.deepEqual(addressOf('192.0.2.23/24'), { address: '192.0.2.23', prefix: 24, family: 4 });
  assert.deepEqual(addressOf('2001:DB8:0:0:0:0:0:20/64'), { address: '2001:db8::20', prefix: 64, family: 6 }, "Java's long form");
  for (const no of ['', '/24', '192.0.2.23', '192.0.2.23/', '192.0.2.23/2x', 'wlan0/24', ':::/1']) assert.equal(addressOf(no), undefined, no);

  // The same address, as Java writes it and as a live socket of this runtime names it.
  const server = createServer((socket) => socket.end());
  server.listen(0, '::1');
  const [failed] = await Promise.race([once(server, 'listening').then(() => []), once(server, 'error')]);
  if (failed) { t.diagnostic('no IPv6 here'); return; }
  const socket = connect((server.address() as { port: number }).port, '::1');
  await once(socket, 'connect');
  assert.equal(addressOf('0:0:0:0:0:0:0:1/128')?.address, socket.localAddress);
  socket.destroy(); server.close();
});

test('onChange hears every list that differs, onLine every list; one that throws holds up no other', () => {
  const nets = createPhoneNets(() => undefined);
  const heard: PhoneNet[][] = [], lines: boolean[] = [];
  nets.onChange(() => { throw new Error('a listener of its own'); });
  const stop = nets.onChange((list) => { heard.push(list); });
  const stopLines = nets.onLine((moved) => { lines.push(moved); });
  nets.take([wifi]);
  nets.take([{ ...wifi, addresses: [...wifi.addresses] }], true); // the same again
  nets.take([wifi, mobile]);
  nets.take([mobile, wifi]); // another order is no change
  nets.take([{ ...wifi, gateway: '192.0.2.254' }, mobile]);
  assert.deepEqual([heard.length, lines], [3, [false, true, false, false, false]]);
  stop(); stopLines();
  nets.take([]);
  assert.deepEqual([heard.length, lines.length], [3, 5]);
});

test('fresh: the app is asked and its answer counts; without one the last list after the limit', async () => {
  let asked = 0;
  const nets = createPhoneNets(() => { asked++; });
  assert.equal(await nets.fresh(20), undefined, 'an app that does not know the question, and no list yet');
  nets.take([wifi]);
  const began = performance.now();
  assert.deepEqual((await nets.fresh(20))?.map((net) => net.name), ['wlan0'], 'the last list');
  assert.ok(performance.now() - began < 900);
  assert.equal(asked, 2);
  const [one, two] = [nets.fresh(), nets.fresh()];
  assert.equal(asked, 3, 'one question for both');
  nets.take([wifi, mobile]);
  assert.deepEqual([(await one)?.length, (await two)?.length], [2, 2]);
  const broken = createPhoneNets(() => { throw new Error('the pipe is closed'); });
  assert.equal(await broken.fresh(), undefined);
});

test('the print counts IPv4 only on a phone, and none that says nothing about the network', () => {
  const { nets, stop } = phone();
  assert.equal(addressPrint(), addressPrint({}), 'no list yet: nothing, whatever this machine has');
  nets.take([{ name: 'wlan0', kind: 'wifi', addresses: ['192.0.2.23/24', 'fe80::1/64', '2001:db8::20/64'] }, { name: 'x0', kind: 'other', addresses: ['169.254.3.4/16', '127.0.0.9/8'] }, mobile]);
  assert.equal(addressPrint(), '192.0.2.23,198.51.100.7');
  assert.equal(addressPrint({ eth: [{ address: '203.0.113.9', internal: false }] as never }), '203.0.113.9', 'interfaces that are handed in count as before');
  stop();
});

test('localGone on a phone: every address of the list is here, IPv6, mobile data and VPN too; without a list nobody can tell', () => {
  const { nets, stop } = phone();
  assert.equal(localGone(at('192.0.2.23')), undefined, 'no list yet');
  assert.equal(localGone(at('127.0.0.1')), false);
  nets.take([wifi, { ...mobile, addresses: ['198.51.100.7/30', '2001:db8:1:0:0:0:0:7/64'] }, { name: 'tun0', kind: 'vpn', addresses: ['203.0.113.5/32'] }]);
  for (const here of ['192.0.2.23', '::ffff:192.0.2.23', '198.51.100.7', '2001:db8:1::7', '203.0.113.5', '127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(localGone(at(here)), false, here);
  assert.equal(localGone(at('192.0.2.24')), true);
  assert.equal(localGone(at('2001:db8:1::8')), true);
  nets.take([]);
  assert.equal(localGone(at('192.0.2.23')), undefined, 'an empty list cuts nothing');
  stop();
});

test('an address that left runs the block when its line arrives, and once', async () => {
  const { nets, ran, stop } = phone(5); // the check of every 15 s, here every 5 ms
  nets.take([wifi, mobile]);
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  assert.equal(ran.blocks, 0, 'the first list, and an address that only came, are taken silently');
  nets.take([mobile]);
  assert.equal(ran.blocks, 1, 'at once');
  nets.take([]);
  assert.equal(ran.blocks, 2, 'the last network is gone and none came');
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  assert.equal(ran.blocks, 2, 'the check keeps the print of the line');
  nets.take([wifi]);
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  assert.equal(ran.blocks, 2, 'a hotspot or a network that came');
  stop();
  nets.take([]);
  assert.equal(ran.blocks, 2, 'stopped');
});

test('the app says the phone changed network: the block runs once, though no address left', async () => {
  const { nets, ran, stop } = phone(5);
  nets.take([mobile]);
  nets.take([mobile, wifi], true);
  assert.equal(ran.blocks, 1, 'Wi-Fi came and carries now, mobile data stays');
  nets.take([mobile, wifi], true);
  assert.equal(ran.blocks, 2, 'other name servers, the same addresses');
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  assert.equal(ran.blocks, 2, 'and not again at the check');
  stop();
});

test('a change of IPv6 alone runs nothing and says nothing of an address that is still here', async () => {
  const { nets, ran, stop } = phone(5);
  const heard: string[][] = [];
  nets.onChange((list) => { heard.push(list.flatMap((net) => net.addresses)); });
  nets.take([{ ...wifi, addresses: ['192.0.2.23/24', '2001:db8::20/64'] }]);
  nets.take([{ ...wifi, addresses: ['192.0.2.23/24', '2001:db8::21/64'] }]);
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  assert.equal(ran.blocks, 0);
  assert.equal(heard.length, 2, 'the silent ones are told too');
  assert.equal(localGone(at('192.0.2.23')), false);
  stop();
});

test('the lines through the app\'s pipe: {"reconnect":true,"nets":[…]} dials a linked PC once; without `nets` as before; IPv6 alone not at all', async () => {
  const { low, high } = await linkedPair({ connectOnPair: false });
  const nets = createPhoneNets(() => undefined);
  usePhoneNets(nets);
  let blocks = 0;
  const stop = watchNetwork(() => { blocks++; low.mesh.reconnect(); }, { every: 60_000 }); // as devices/connect.ts does
  const queue: string[] = [];
  let wake: (() => void) | undefined, ended = false;
  async function* lines() {
    for (;;) {
      while (queue.length) yield queue.shift()!;
      if (ended) return;
      await new Promise<void>((resolve) => { wake = resolve; });
    }
  }
  const run = attend({ lines: lines(), say: () => undefined, join: async () => 'joined', leave: async () => undefined, due: () => undefined, log: () => undefined, reconnect: () => low.mesh.reconnect(), nets: nets.take });
  const send = async (line: object) => { queue.push(JSON.stringify(line)); wake?.(); await settle(); };

  await send({ nets: [wifi] });
  assert.deepEqual([blocks, high.accepted.length], [0, 0], 'the list at the start dials nothing');
  await send({ reconnect: true, nets: [{ ...wifi, addresses: ['192.0.2.40/24'] }] });
  await until(() => linkedBoth(low, high), 'the link');
  assert.deepEqual([blocks, high.accepted.length], [1, 1], 'the block and the reconnect of one line are one dial');
  const dialed = high.accepted.length;
  await send({ nets: [{ ...wifi, addresses: ['192.0.2.40/24', '2001:db8::21/64'] }] });
  assert.deepEqual([blocks, high.accepted.length, linkedBoth(low, high)], [1, dialed, true]);
  await send({ reconnect: true }); // an app from before the list
  assert.equal(blocks, 1, 'without a list the block is not run by the line');
  ended = true; wake?.();
  await run;
  stop();
});

test('on a PC there is no list: the interfaces of Node count as before', () => {
  assert.equal(phoneNets(), undefined);
  assert.equal(localGone(at('192.0.2.23')), localGone(at('192.0.2.24')));
});
