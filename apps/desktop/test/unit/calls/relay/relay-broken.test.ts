// Broken and hostile packets at the meeting relay on a company PC (runtime/calls/relay/stun.ts, turn.ts): none throws, none
// leaves anything behind, and none is answered with much more than it brought. The random ones come from a fixed seed, so a
// failure here is the same failure everywhere.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ATTR, METHOD, build, parse, text } from '../../../../src/runtime/calls/relay/stun.ts';
import { Relay } from '../../../../src/runtime/calls/relay/turn.ts';
import { TRANSPORT_UDP, TurnClient, peerAttribute } from './turn-client.ts';

const ID = Buffer.from('0123456789ab');

/** Numbers that are the same in every run (mulberry32). */
function dice(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

function relayWith(user = 'a') {
  const clock = { now: 1_800_000_000_000 };
  const relay = new Relay({ now: () => clock.now, limits: { strangerAnswers: 1e9, allStrangerAnswers: 1e9, requestsPerLogin: 1e9 } });
  relay.hold('m', [{ name: 'a', word: 'wa' }, { name: 'b', word: 'wb' }]);
  return { relay, clock, client: new TurnClient(relay, user, 'wa', { address: '93.200.1.1', port: 50001 }) };
}

const good = () => build('request', METHOD.allocate, ID, [TRANSPORT_UDP, [ATTR.username, text('a')], [ATTR.realm, text('autark')], [ATTR.nonce, text('n')], peerAttribute('192.0.2.1', 1, ID)], Buffer.alloc(16));
const patched = (at: number, ...bytes: number[]) => { const data = good(); Buffer.from(bytes).copy(data, at); return data; };

test('what is no message is refused as a whole', () => {
  const whole = good();
  assert.ok(parse(whole));
  const cases: Record<string, Buffer> = {
    nothing: Buffer.alloc(0),
    'one byte': Buffer.from([0]),
    'half a header': whole.subarray(0, 12),
    'a header that promises more': whole.subarray(0, 20),
    'cut in an attribute': whole.subarray(0, whole.length - 4),
    'more than it says': Buffer.concat([whole, Buffer.alloc(4)]),
    'no magic': patched(4, 0),
    'a length that is no multiple of four': patched(2, 0, whole.length - 21),
    'a length beyond everything': patched(2, 0xff, 0xfc),
    'an attribute longer than the message': patched(22, 0xff, 0xff),
    'an address of a strange length': build('request', METHOD.permission, ID, [[ATTR.peer, Buffer.alloc(5)]]),
    'an address of no family': build('request', METHOD.permission, ID, [[ATTR.peer, Buffer.alloc(8)]]),
    'IPv6 said, IPv4 sent': build('request', METHOD.permission, ID, [[ATTR.peer, Buffer.from([0, 2, 0, 0, 1, 2, 3, 4])]]),
    'nine peers': build('request', METHOD.permission, ID, Array.from({ length: 9 }, () => peerAttribute('192.0.2.1', 1, ID))),
    'twenty-five attributes': build('request', METHOD.allocate, ID, Array.from({ length: 25 }, () => [0x8022, Buffer.alloc(0)] as const)),
    'an integrity of the wrong length': build('request', METHOD.allocate, ID, [[ATTR.integrity, Buffer.alloc(4)]]),
    'a web request': Buffer.from('GET / HTTP/1.1\r\nHost: 192.168.178.1\r\n\r\n'),
    'a TLS greeting': Buffer.from('16030100c8010000c40303', 'hex'),
    DTLS: Buffer.from('16fefd0000000000000000', 'hex'),
    RTP: Buffer.concat([Buffer.from([0x80, 0x60]), Buffer.alloc(40)]),
  };
  for (const [what, data] of Object.entries(cases)) {
    const { relay, client } = relayWith();
    assert.equal(parse(data), undefined, what);
    assert.equal(relay.packet(client, data), false, what);
    assert.equal(client.take().length, 0, `${what}: no answer`);
  }
});

test('answers and channel packets from a stranger get no answer', () => {
  const { client } = relayWith();
  for (const kind of ['success', 'error'] as const) assert.equal(client.raw(build(kind, METHOD.allocate, ID, [])), false);
  assert.equal(client.channel(0x4001, Buffer.from('x')), false);
  client.indicate('192.168.178.1', 80, Buffer.from('x'));
  assert.equal(client.take().length, 0);
});

test('a channel packet that says more than it brings is dropped', () => {
  const { client, relay } = relayWith();
  assert.equal(client.allocate(), 0);
  client.take();
  assert.equal(client.raw(Buffer.from([0x40, 0x01, 0xff, 0xff, 1, 2, 3, 4])), false);
  assert.equal(client.raw(Buffer.from([0x40, 0x01, 0, 1])), false);
  assert.equal(relay.use().packets, 0);
});

test('a hundred thousand broken packets: nothing thrown, nothing kept, no answer much larger than its question', () => {
  const { relay, client, clock } = relayWith();
  const roll = dice(20261222);
  const seeds = [good(), build('request', METHOD.binding, ID, []), build('request', METHOD.allocate, ID, [TRANSPORT_UDP]), build('indication', METHOD.send, ID, [peerAttribute('192.168.178.1', 80, ID), [ATTR.data, Buffer.alloc(30)]]),
    build('request', METHOD.channel, ID, [[ATTR.channel, Buffer.from([0x40, 1, 0, 0])], peerAttribute('10.0.0.1', 80, ID)]), Buffer.from([0x40, 0x01, 0, 4, 1, 2, 3, 4])];
  let answered = 0;
  let worst = 0;
  const before = process.memoryUsage().heapUsed;
  for (let round = 0; round < 100_000; round++) {
    let data = Buffer.from(roll(8) === 0 ? Uint8Array.from({ length: roll(200) }, () => roll(256)) : seeds[roll(seeds.length)]);
    for (let changes = roll(4); changes > 0 && data.length; changes--) data[roll(data.length)] = roll(256);
    if (roll(4) === 0) data = data.subarray(0, roll(data.length + 1));
    client.raw(data);
    clock.now += 1;
    for (const answer of client.take()) { answered++; worst = Math.max(worst, answer.length - data.length); assert.ok(answer.length <= 72, `${answer.length} bytes`); }
  }
  relay.sweep();
  assert.ok(answered > 1000, 'some were questions a stranger may ask');
  assert.ok(worst <= 44, `an answer had ${worst} bytes more than its question`);
  assert.deepEqual(relay.use(), { meetings: 1, logins: 2, allocations: 0, packets: 0, bytes: 0, dropped: 0 });
  assert.ok(process.memoryUsage().heapUsed - before < 64_000_000);
});

test('the same from a client that is logged in: he reaches nobody new and the relay stays whole', () => {
  const { relay, client, clock } = relayWith();
  assert.equal(client.allocate(), 0);
  const b = new TurnClient(relay, 'b', 'wb', { address: '93.200.2.2', port: 50002 });
  assert.equal(b.allocate(), 0);
  client.take(); b.take();
  const roll = dice(7);
  for (let round = 0; round < 50_000; round++) {
    const data = roll(2) ? Buffer.concat([Buffer.from([0x40 | roll(64), roll(256), 0, roll(64)]), Buffer.alloc(roll(64))]) : build('indication', METHOD.send, ID, [peerAttribute(`${roll(256)}.${roll(256)}.${roll(256)}.${roll(256)}`, roll(65536), ID), [ATTR.data, Buffer.alloc(roll(40))]]);
    client.raw(data);
    clock.now += 1;
  }
  assert.equal(b.take().length, 0);
  assert.equal(relay.use().packets, 0);
  assert.equal(relay.use().allocations, 2);
});
