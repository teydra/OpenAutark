// The TURN server of the meeting relay on a company PC (runtime/calls/relay/turn.ts, stun.ts): its bytes against the
// published examples (RFC 5769), what a login gets, what ends and when, and the limits.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Bucket, StrangerLimit, LIMITS, senderOf } from '../../../../src/runtime/calls/relay/limits.ts';
import { ATTR, METHOD, addressBytes, build, errorOf, loginKey, parse, readAddress, verified, writeAddress } from '../../../../src/runtime/calls/relay/stun.ts';
import { Relay } from '../../../../src/runtime/calls/relay/turn.ts';
import { TRANSPORT_UDP, TurnClient, carried, codeOf, peerAttribute } from './turn-client.ts';

const hex = (value: string) => Buffer.from(value.replace(/\s+/g, ''), 'hex');

function pair(limits: Partial<typeof LIMITS> = {}, tcp = false) {
  const clock = { now: 1_800_000_000_000 };
  const used: string[] = [];
  const relay = new Relay({ now: () => clock.now, limits, used: (login, client) => used.push(`${login} ${client.address}`) });
  relay.hold('m', [{ name: 'a', word: 'wa' }, { name: 'b', word: 'wb' }]);
  const a = new TurnClient(relay, 'a', 'wa', { address: '93.200.1.1', port: 50001, tcp });
  const b = new TurnClient(relay, 'b', 'wb', { address: '2003:e1:5:6::7', port: 50002 });
  return { relay, a, b, clock, used };
}
function joined(limits: Partial<typeof LIMITS> = {}, tcp = false) {
  const all = pair(limits, tcp);
  assert.deepEqual([all.a.allocate(), all.b.allocate()], [0, 0]);
  assert.deepEqual([all.a.bind(0x4001, all.b.relayed!.ip, all.b.relayed!.port), all.b.bind(0x4002, all.a.relayed!.ip, all.a.relayed!.port)], [0, 0]);
  return all;
}

test('RFC 5769, 2.4: the published request with a long-term login is read and verified', () => {
  const request = hex(`000100602112a44278ad3433c6ad72c029da412e
    00060012e3839ee38388e383aae38383e382afe382b90000
    0015001c662f2f3439396b39353464364f4c33346f4c394653547679363473 41
    0014000b6578616d706c652e6f726700
    00080014f67024656dd64a3e02b8e0712e85c9a28ca89666`);
  const message = parse(request)!;
  assert.equal(message.kind, 'request');
  assert.equal(message.method, METHOD.binding);
  const key = loginKey('マトリックス', 'example.org', 'TheMatrIX');
  assert.equal(verified(request, message, key), true);
  assert.equal(verified(request, message, loginKey('マトリックス', 'example.org', 'TheMatrix')), false);
  const other = Buffer.from(request);
  other[30] ^= 1;
  assert.equal(verified(other, parse(other)!, key), false);
});

test('RFC 5769, 2.2 and 2.3: the published addresses, read and written', () => {
  const id = hex('b7e7a701bc34d686fa87dfae');
  const four = hex('0001a147e112a643');
  const six = hex('0002a1470113a9faa5d3f179bc25f4b5bed2b9d9');
  assert.deepEqual(readAddress(four, id), { family: 4, ip: '192.0.2.1', port: 32853 });
  assert.deepEqual(readAddress(six, id), { family: 6, ip: '2001:db8:1234:5678:11:2233:4455:6677', port: 32853 });
  assert.deepEqual(writeAddress(addressBytes('192.0.2.1'), 32853, id), four);
  assert.deepEqual(writeAddress(addressBytes('2001:db8:1234:5678:11:2233:4455:6677'), 32853, id), six);
  assert.deepEqual(addressBytes('::ffff:10.1.2.3'), Buffer.from([10, 1, 2, 3]));
  assert.equal(addressBytes('fe80::1%12').toString('hex'), 'fe800000000000000000000000000001');
});

test('a browser that asks for its own address gets it, over IPv4 and IPv6', () => {
  const { a, b } = pair();
  for (const [client, ip] of [[a, '93.200.1.1'], [b, '2003:e1:5:6:0:0:0:7']] as const) {
    client.raw(build('request', METHOD.binding, randomBytes(12), []));
    const answer = parse(client.take()[0])!;
    assert.deepEqual(readAddress(answer.attrs.get(ATTR.mapped)!, answer.id), { family: ip.includes(':') ? 6 : 4, ip, port: client.port });
  }
});

test('logging in: asked for a login first, then a name of its own for ten minutes', () => {
  const { a, relay, used } = pair();
  const first = a.knock()!;
  assert.equal(errorOf(first), 401);
  assert.equal(first.attrs.get(ATTR.realm)!.toString(), 'autark');
  assert.equal(relay.use().allocations, 0);
  assert.deepEqual(used, []);
  const id = randomBytes(12);
  assert.equal(a.allocate(id), 0);
  const name = { ...a.relayed! };
  assert.match(name.ip, /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/);
  assert.equal(a.allocate(id), 0, 'the same request sent again');
  assert.deepEqual(a.relayed, name);
  assert.equal(a.allocate(), 437, 'a second one from the same address');
  assert.equal(relay.use().allocations, 1);
  assert.deepEqual(used, ['a 93.200.1.1']);
});

test('a wrong word, an unknown name, a name of another client\'s allocation', () => {
  const { a, relay } = pair();
  for (const [user, word] of [['a', 'wrong'], ['nobody', 'wa'], ['__proto__', '']]) {
    assert.equal(new TurnClient(relay, user, word, { address: '1.2.3.4', port: 1 }).allocate(), 401, user);
  }
  assert.equal(a.allocate(), 0);
  const b = new TurnClient(relay, 'b', 'wb', { address: a.address, port: a.port });
  b.nonce = a.nonce;
  assert.equal(b.refresh(), 441);
  assert.equal(relay.use().allocations, 1);
});

test('a nonce is one client\'s, and is good for ten to twenty minutes', () => {
  const { a, b, clock } = pair();
  a.knock();
  b.nonce = a.nonce;
  assert.equal(codeOf(b.ask(METHOD.allocate, () => [TRANSPORT_UDP])), 438);
  assert.equal(a.allocate(), 0);
  clock.now += 9 * 60_000;
  assert.equal(a.refresh(), 0);
  clock.now += 12 * 60_000;
  assert.equal(a.refresh(), 438);
});

test('strangers who use up all answers do not keep a member from a fresh nonce', () => {
  const { relay, a, b, clock } = pair({ allStrangerAnswers: 5 });
  assert.equal(a.allocate(), 0);
  for (let i = 0; i < 2; i++) { clock.now += 9 * 60_000; a.knock(); assert.equal(a.refresh(), 0); }
  clock.now += 9 * 60_000;
  a.nonce = 'an old one';
  for (let i = 0; i < 20; i++) new TurnClient(relay, 'x', 'y', { address: `93.200.2.${i}`, port: 1 }).knock();
  assert.equal(b.knock(), undefined, 'no answer is left for somebody new');
  assert.equal(a.refresh(), 438);
  const wrong = new TurnClient(relay, 'a', 'not it', { address: a.address, port: a.port });
  wrong.nonce = a.nonce;
  assert.equal(wrong.refresh(), -1, 'a known name alone is a stranger');
});

test('what a client asks that this relay does not do', () => {
  const { a } = pair();
  a.knock();
  assert.equal(codeOf(a.ask(METHOD.allocate)), 400, 'no transport');
  assert.equal(codeOf(a.ask(METHOD.allocate, () => [[ATTR.transport, Buffer.from([6, 0, 0, 0])]])), 442, 'TCP to the peer');
  assert.equal(codeOf(a.ask(METHOD.allocate, () => [TRANSPORT_UDP, [ATTR.family, Buffer.from([2, 0, 0, 0])]])), 440, 'an IPv6 name');
  const odd = a.ask(METHOD.allocate, () => [TRANSPORT_UDP, [0x0018, Buffer.from([128])]])!;
  assert.equal(errorOf(odd), 420, 'an even port');
  assert.deepEqual(odd.attrs.get(ATTR.unknown), Buffer.from([0x00, 0x18]));
  assert.equal(a.refresh(), 437, 'nothing to refresh');
  assert.equal(a.permit('192.0.2.1'), 437);
  assert.equal(a.allocate(), 0);
  assert.equal(codeOf(a.ask(METHOD.permission)), 400, 'a permission for nobody');
  assert.equal(codeOf(a.ask(5)), 400, 'no method of TURN');
});

test('an allocation ends after ten minutes unless it is refreshed, at once with 0, and with its TCP line', () => {
  const { a, b, relay, clock } = joined();
  for (let minutes = 0; minutes < 30; minutes += 9) { clock.now += 9 * 60_000; b.nonce = ''; b.knock(); assert.equal(b.refresh(), 0); }
  relay.sweep();
  assert.equal(relay.use().allocations, 1, 'a did not refresh');
  assert.equal(a.channel(0x4001, Buffer.from('x')), false);
  assert.equal(b.refresh(0), 0);
  assert.equal(relay.use().allocations, 0);
  const line = joined({}, true);
  assert.equal(line.relay.knows(line.a), true);
  line.relay.gone(line.a);
  assert.equal(line.relay.knows(line.a), false);
  assert.equal(line.relay.use().allocations, 1);
});

test('permissions end after five minutes, channels after ten', () => {
  const { a, b, clock } = joined();
  const send = () => { a.channel(0x4001, Buffer.from('x')); return b.take().length; };
  assert.equal(send(), 1);
  clock.now += 5 * 60_000;
  assert.equal(send(), 0, 'b\'s permission for a is over');
  assert.equal(b.permit(a.relayed!.ip), 0);
  assert.equal(send(), 1);
  clock.now += 4 * 60_000;
  assert.equal(b.permit(a.relayed!.ip), 0);
  assert.deepEqual([a.refresh(), b.refresh()], [0, 0]);
  clock.now += 60_000;
  assert.equal(b.permit(a.relayed!.ip), 0);
  assert.equal(send(), 0, 'a\'s channel is over');
});

test('a channel stays with its peer, and its number with its channel', () => {
  const { a, b } = joined();
  assert.equal(a.bind(0x4001, b.relayed!.ip, b.relayed!.port), 0, 'again');
  assert.equal(a.bind(0x4009, b.relayed!.ip, b.relayed!.port), 400, 'a second number for the same peer');
  assert.equal(a.bind(0x3fff, b.relayed!.ip, b.relayed!.port), 400);
  assert.equal(a.bind(0x8000, b.relayed!.ip, b.relayed!.port), 400);
});

test('a packet arrives as it was sent, on a TCP line filled up to a multiple of four', () => {
  const { a, b } = joined({}, true);
  for (const size of [0, 1, 2, 3, 4, 5, 1200]) {
    const data = randomBytes(size);
    a.channel(0x4001, data);
    b.channel(0x4002, data);
    const [udp, tcp] = [b.take()[0], a.take()[0]];
    assert.equal(udp.length, 4 + size);
    assert.equal(tcp.length, 4 + Math.ceil(size / 4) * 4);
    for (const packet of [udp, tcp]) assert.deepEqual(packet.subarray(4, 4 + packet.readUInt16BE(2)), data);
    assert.equal(tcp.subarray(4 + size).every((byte) => byte === 0), true, 'nothing of this PC\'s memory goes along');
  }
});

test('the limits: allocations, peers, requests, bytes', () => {
  const { relay, a, b } = pair({ allocations: 3, allocationsPerLogin: 2 });
  const at = (user: string, word: string, port: number) => new TurnClient(relay, user, word, { address: '93.200.1.1', port }).allocate();
  assert.deepEqual([at('a', 'wa', 1), at('a', 'wa', 2), at('a', 'wa', 3)], [0, 0, 486]);
  assert.deepEqual([at('b', 'wb', 4), at('b', 'wb', 5)], [0, 508]);
  assert.equal(a.allocate(), 486);
  assert.equal(b.allocate(), 508);

  const few = joined({ requestsPerLogin: 5 });
  const answers = Array.from({ length: 40 }, () => few.a.refresh());
  assert.ok(answers.filter((code) => code === 0).length <= 10);
  assert.equal(answers.at(-1), -1, 'silence');

  const slow = joined({ loginBytes: 10_000 });
  for (let i = 0; i < 100; i++) slow.a.channel(0x4001, Buffer.alloc(1000));
  assert.equal(slow.b.take().length, 5, 'half a second at once');
  assert.equal(slow.relay.use().dropped, 95);
  slow.clock.now += 1000;
  for (let i = 0; i < 100; i++) slow.a.channel(0x4001, Buffer.alloc(1000));
  assert.equal(slow.b.take().length, 5);

  const all = joined({ totalBytes: 8_000 });
  for (let i = 0; i < 10; i++) { all.a.channel(0x4001, Buffer.alloc(1000)); all.b.channel(0x4002, Buffer.alloc(1000)); }
  assert.equal(all.a.take().length + all.b.take().length, 2);

  // a packet with nothing in it costs no bytes, and is as much work as any other
  const empty = joined({ packetsPerLogin: 40 });
  for (let i = 0; i < 100; i++) empty.a.channel(0x4001, Buffer.alloc(0));
  assert.equal(empty.b.take().length, 10, 'a quarter of a second at once');
  assert.equal(empty.relay.use().dropped, 90);
  empty.clock.now += 1000;
  for (let i = 0; i < 100; i++) empty.a.channel(0x4001, Buffer.alloc(0));
  assert.equal(empty.b.take().length, 10);

  // what one limit refuses is not taken from the others: b's own bytes are still there once the relay has room again
  const both = joined({ totalPackets: 40, loginBytes: 2_000 });
  for (let i = 0; i < 100; i++) both.a.channel(0x4001, Buffer.alloc(0));
  assert.equal(both.b.take().length, 10);
  both.b.channel(0x4002, Buffer.alloc(1000));
  assert.equal(both.a.take().length, 0);
  both.clock.now += 25;
  both.b.channel(0x4002, Buffer.alloc(1000));
  assert.equal(both.a.take().length, 1);
});

test('peers and channels of one client stay few, and ended ones make room', () => {
  const clock = { now: 1_800_000_000_000 };
  const relay = new Relay({ now: () => clock.now, limits: { peersPerAllocation: 2 } });
  relay.hold('m', ['a', 'b', 'c', 'd'].map((name) => ({ name, word: name })));
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name, index) => new TurnClient(relay, name, name, { address: '93.200.1.1', port: index + 1 }));
  for (const client of [a, b, c, d]) assert.equal(client.allocate(), 0);
  const ips = new Set([b, c, d].map((client) => client.relayed!.ip));
  if (ips.size === 3) { // three names of one address need one permission
    assert.deepEqual([a.permit(b.relayed!.ip), a.permit(c.relayed!.ip), a.permit(d.relayed!.ip)], [0, 0, 508]);
    clock.now += 5 * 60_000;
    assert.equal(a.permit(d.relayed!.ip), 0);
    clock.now -= 5 * 60_000;
  }
  clock.now += 5 * 60_000;
  assert.deepEqual([a, b, c, d].map((client) => client.refresh()), [0, 0, 0, 0]);
  clock.now += 5 * 60_000;
  assert.deepEqual([b, c, d].map((client, index) => a.bind(0x4001 + index, client.relayed!.ip, client.relayed!.port)), [0, 0, 508]);
});

test('strangers: so many answers a second for one, so many for all, and a memory that ends', () => {
  const limit = new StrangerLimit({ ...LIMITS, strangerAnswers: 10, allStrangerAnswers: 100 }, 0);
  const count = (address: () => string, tries: number, now: number) => Array.from({ length: tries }, () => limit.take(address(), now)).filter(Boolean).length;
  assert.equal(count(() => '1.1.1.1', 1000, 0), 40);
  let next = 0;
  assert.equal(count(() => `2.${(next >> 16) & 255}.${(next >> 8) & 255}.${next++ & 255}`, 10_000, 0), 60);
  assert.ok(limit.size <= 4096);
  assert.equal(senderOf('2003:e1:5:6:7:8:9:a'), senderOf('2003:e1:5:6:ffff::1'));
  assert.notEqual(senderOf('2003:e1:5:6::1'), senderOf('2003:e1:5:7::1'));
  const bucket = new Bucket(10, 10, 1000);
  assert.equal(bucket.take(10, 1000), true);
  assert.equal(bucket.take(1, 500), false, 'a clock that goes back gives nothing');
});

test('carried() reads both forms', () => {
  const id = randomBytes(12);
  assert.deepEqual(carried(build('indication', METHOD.data, id, [peerAttribute('192.0.2.1', 9, id), [ATTR.data, Buffer.from('x')]])), { data: 'x', from: '192.0.2.1:9' });
});
