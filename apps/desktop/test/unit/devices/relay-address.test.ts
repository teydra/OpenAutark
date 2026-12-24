// 12.1.8 (23.12.2026): the meeting server's last address (runtime/devices/relay-address.ts) for a PC whose name lookup fails: when the kept
// addresses are used, what counts as none, and what is written when. The lookup and the clock are the test's own; nothing connects.
// The same cases for the native wake helper: test/unit/computer/wake-helper-cs/WakeHelperTests.cs ("address: …").
// Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { LookupFunction } from 'node:net';
import { LOOKUP_PATIENT_MS, LOOKUP_WAIT_MS, RelayAddresses, addressesToKeep, hostOf, keptAddresses } from '../../../src/runtime/devices/relay-address.ts';

const HOST = 'a.example';
const URL_ = `wss://${HOST}/autark`;
const NOW = 1_800_000_000_000;
const file = (addresses: unknown, more: object = {}) => JSON.stringify({ v: 1, host: HOST, addresses, at: NOW - 60_000, ...more });

type Answer = (error: Error | null, address: string | Array<{ address: string; family: number }>, family?: number) => void;

/** A RelayAddresses on a file in memory; `asked` holds the callbacks of its lookups, which the test answers (or not). */
function rig(t: TestContext, text = '') {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = { text, asked: [] as Answer[], lines: [] as string[], writes: 0, now: NOW };
  const addresses = new RelayAddresses({
    read: () => s.text,
    write: (value) => { s.text = value; s.writes++; },
    log: (line) => { s.lines.push(line); },
    lookup: ((_host: string, _options: unknown, callback: Answer) => { s.asked.push(callback); }) as unknown as LookupFunction,
    now: () => s.now,
  });
  /** One lookup as net and tls ask it (every address); `got` stays undefined until it answers. */
  const look = (host = HOST, all = true) => {
    const one: { got?: unknown; calls: number } = { calls: 0 };
    addresses.lookup(host, { all }, ((error: Error | null, address: unknown, family?: number) => {
      one.calls++;
      one.got = error ? error.message : Array.isArray(address) ? address.map((entry: { address: string; family: number }) => `${entry.address}/${entry.family}`).join(' ') : `${String(address)}/${family}`;
    }) as Parameters<LookupFunction>[2]);
    return one;
  };
  return { s, addresses, look, pass: (ms: number) => t.mock.timers.tick(ms) };
}
const fails = new Error('getaddrinfo ENOTFOUND');

test('only the addresses kept for this host count; a missing, broken or other host\'s file is none', () => {
  assert.deepEqual(keptAddresses(file(['192.0.2.7', '2001:db8::7']), HOST), ['192.0.2.7', '2001:db8::7']);
  assert.deepEqual(keptAddresses(file(['192.0.2.7'], { host: 'b.example' }), HOST), []);
  for (const text of ['', '{"v":1,"host":"a.exa', '[]', 'null', '7', file('192.0.2.7'), file(['192.0.2.7'], { v: 2 })]) assert.deepEqual(keptAddresses(text, HOST), [], text);
  assert.deepEqual(keptAddresses(file([7, null, '', HOST, '192.0.2.7:443', 'fe80::1%eth0', '1.2.3', '192.0.2.8']), HOST), ['192.0.2.8']);
  assert.equal(keptAddresses(file(Array.from({ length: 9 }, (_, i) => `192.0.2.${i + 1}`)), HOST).length, 8);
  assert.deepEqual(keptAddresses(file(['192.0.2.7'], { host: '' }), ''), [], 'no host');
});

test('the lookup fails: the kept addresses at once, in both shapes a caller asks for, and one line in the log', (t) => {
  const { s, look } = rig(t, file(['192.0.2.7', '2001:db8::7']));
  const all = look();
  s.asked[0]!(fails, '');
  assert.equal(all.got, '192.0.2.7/4 2001:db8::7/6');
  const one = look(HOST.toUpperCase(), false);
  s.asked[1]!(fails, '');
  assert.equal(one.got, '2001:db8::7/6', 'the second attempt begins with the next address');
  assert.deepEqual(s.lines, ['the name lookup of the meeting server gave nothing: connecting to its last address']);
});

test('a kept address that answers but is refused does not block the others: each attempt begins with the next, after a good connection with the first', (t) => {
  const { s, look, pass, addresses } = rig(t, file(['192.0.2.7', '192.0.2.8', '2001:db8::7']));
  const attempt = (all: boolean) => { const one = look(HOST, all); s.asked.at(-1)!(fails, ''); return one.got; };
  assert.deepEqual([attempt(true), attempt(true), attempt(true), attempt(true)], [
    '192.0.2.7/4 192.0.2.8/4 2001:db8::7/6', '192.0.2.8/4 2001:db8::7/6 192.0.2.7/4', '2001:db8::7/6 192.0.2.7/4 192.0.2.8/4', '192.0.2.7/4 192.0.2.8/4 2001:db8::7/6',
  ]);
  assert.equal(attempt(false), '192.0.2.8/4', 'the same for a caller that asks for one');
  addresses.worked(URL_, '192.0.2.8');
  assert.equal(attempt(false), '192.0.2.7/4');
  const hangs = look(HOST, false);
  pass(LOOKUP_WAIT_MS);
  assert.equal(hangs.got, '192.0.2.8/4', 'a lookup that hangs counts the same');
});

test('the lookup hangs: the kept addresses after 2 s, its late answer changes nothing; the next attempt waits 8 s, because the server may have moved', (t) => {
  const { s, look, pass, addresses } = rig(t, file(['192.0.2.7']));
  const first = look();
  pass(LOOKUP_WAIT_MS - 1);
  assert.equal(first.got, undefined);
  pass(1);
  assert.equal(first.got, '192.0.2.7/4');
  s.asked[0]!(null, [{ address: '192.0.2.9', family: 4 }]);
  assert.equal(first.calls, 1);
  const second = look(); // the kept address did not connect
  pass(LOOKUP_PATIENT_MS - 1);
  assert.equal(second.got, undefined);
  s.asked[1]!(null, [{ address: '192.0.2.9', family: 4 }]);
  assert.equal(second.got, '192.0.2.9/4', 'a slow lookup gets through');
  addresses.worked(URL_, '192.0.2.9');
  assert.deepEqual((JSON.parse(s.text) as { addresses: string[] }).addresses, ['192.0.2.9']);
  const third = look();
  pass(LOOKUP_WAIT_MS);
  assert.equal(third.got, '192.0.2.9/4', 'after a connection that worked it is 2 s again');
});

test('nothing kept for this host: the lookup alone decides, however long it takes', (t) => {
  for (const text of ['', '{"v":1,"host":"a.exa', file(['192.0.2.7'], { host: 'b.example' })]) {
    const { s, look, pass } = rig(t, text);
    const slow = look();
    pass(60_000);
    assert.equal(slow.got, undefined, text);
    s.asked[0]!(null, [{ address: '192.0.2.9', family: 4 }]);
    assert.equal(slow.got, '192.0.2.9/4');
    const failing = look();
    s.asked[1]!(fails, '');
    assert.equal(failing.got, fails.message, text);
    assert.deepEqual(s.lines, []);
    t.mock.timers.reset();
  }
});

test('the server\'s address was changed while a lookup hung: the old host\'s late answer does not land in the new host\'s file', (t) => {
  const { s, look, addresses } = rig(t);
  look();
  look('b.example');
  s.asked[1]!(null, [{ address: '192.0.2.20', family: 4 }]);
  s.asked[0]!(null, [{ address: '192.0.2.7', family: 4 }]);
  addresses.worked('wss://b.example/autark', '192.0.2.20');
  assert.deepEqual(JSON.parse(s.text), { v: 1, host: 'b.example', addresses: ['192.0.2.20'], at: NOW });
});

test('what is kept after a connection that worked, and when it is written again', (t) => {
  const { s, look, addresses } = rig(t);
  look();
  s.asked[0]!(null, [{ address: '192.0.2.7', family: 4 }, { address: '192.0.2.8', family: 4 }]);
  addresses.worked(URL_, '::ffff:192.0.2.8');
  assert.equal(s.text, `{"v":1,"host":"${HOST}","addresses":["192.0.2.8","192.0.2.7"],"at":${NOW}}\n`, 'the one that connected first, then the others of that lookup');
  s.now += 60_000;
  addresses.worked(URL_, '192.0.2.7');
  assert.equal(s.writes, 1, 'known');
  s.now += 24 * 60 * 60_000;
  addresses.worked(URL_, '192.0.2.7');
  assert.deepEqual(JSON.parse(s.text), { v: 1, host: HOST, addresses: ['192.0.2.8', '192.0.2.7'], at: s.now }, 'older than a day: its time again');
  addresses.worked('wss://192.0.2.7/autark', '192.0.2.7');
  addresses.worked('wss://[2001:db8::7]/autark', '2001:db8::7');
  addresses.worked(URL_, undefined);
  assert.equal(s.writes, 2, 'an address in place of a name needs no lookup');
  assert.deepEqual(addressesToKeep(['192.0.2.7', '192.0.2.8'], '192.0.2.7', ['192.0.2.7']), ['192.0.2.7'], 'one is gone');
  assert.deepEqual(addressesToKeep(['192.0.2.7'], '192.0.2.9', []), ['192.0.2.9'], 'moved');
  assert.equal(addressesToKeep(['192.0.2.7'], 'fe80::1%eth0', []), undefined);
});

test('the host of an address', () => {
  assert.equal(hostOf('wss://Relay.Example:8443/autark'), 'relay.example');
  assert.equal(hostOf('wss://[2001:DB8::7]/autark'), '2001:db8::7');
  assert.equal(hostOf('no address'), '');
});
