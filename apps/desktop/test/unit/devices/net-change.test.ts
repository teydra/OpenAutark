// identity-sync P1 (30.11.2026): the print of this PC's addresses (devices/net-change.ts) moves with the network and only
// with it (loopback and link-local left out); a socket whose own address left this PC is told apart from one whose
// address is still here or that cannot tell; the watch calls once per change, never for an unchanged print.
// Owns: these assertions only. Never: real interfaces in the print checks.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { networkInterfaces } from 'node:os';
import { NET_CHECK_MS, addressPrint, localGone, watchNetwork } from '../../../src/runtime/devices/net-change.ts';

type Interfaces = ReturnType<typeof networkInterfaces>;
const entry = (address: string, internal = false) => ({ address, internal, family: address.includes(':') ? 'IPv6' : 'IPv4', netmask: '', mac: '', cidr: null }) as never;

test('the print: own addresses sorted; loopback, link-local and the IPv4-mapped prefix say nothing about the network', () => {
  const wifi: Interfaces = { lo: [entry('127.0.0.1', true), entry('::1', true)], wlan: [entry('192.168.1.20'), entry('fe80::1%12'), entry('2001:db8::20')], other: [entry('169.254.3.4')] };
  assert.equal(addressPrint(wifi), '192.168.1.20,2001:db8::20');
  const cable: Interfaces = { lo: [entry('127.0.0.1', true)], eth: [entry('192.168.1.21')] };
  assert.notEqual(addressPrint(cable), addressPrint(wifi), 'Wi-Fi → cable moves it');
  assert.equal(addressPrint({ b: [entry('10.0.0.2')], a: [entry('::ffff:10.0.0.1')] }), '10.0.0.1,10.0.0.2', 'the order of the adapters does not matter');
  assert.equal(addressPrint({ lo: [entry('127.0.0.1', true)] }), '', 'offline: an empty print');
});

test('localGone: a socket on an address that left is gone; one still here is not; one that cannot tell is undefined', () => {
  const here: Interfaces = { eth: [entry('192.168.1.21')] };
  assert.equal(localGone({ _socket: { localAddress: '192.168.1.20' } }, here), true);
  assert.equal(localGone({ _socket: { localAddress: '::ffff:192.168.1.21' } }, here), false);
  assert.equal(localGone({ _socket: {} }, here), undefined);
  assert.equal(localGone({}, here), undefined);
  assert.equal(localGone(undefined, here), undefined);
  assert.equal(localGone({ _socket: { localAddress: '127.0.0.1' } }), false, 'loopback is always on this PC');
});

test('the watch: one call per change of the print, none while it stays; a failing read keeps the last print; stop ends it', async () => {
  assert.equal(NET_CHECK_MS, 15_000, 'the keepalive\'s 15 s');
  const prints = ['a', 'a', 'b', 'b', 'FAIL', 'b', 'c'];
  let calls = 0;
  let index = 0;
  const stop = watchNetwork(() => { calls++; }, { every: 5, print: () => { const next = prints[Math.min(index++, prints.length - 1)]; if (next === 'FAIL') throw new Error('no interfaces'); return next; } });
  const until = Date.now() + 3_000; // the clock's steps differ (about 15 ms on Windows): wait for every print to be read
  while (index <= prints.length && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 10));
  stop();
  const after = calls;
  assert.equal(after, 2, 'a → b and b → c, nothing for the repeats or the failed read');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(calls, after, 'stopped');
});
