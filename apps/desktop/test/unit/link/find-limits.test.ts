// What one relay, or a stranger who knows a topic, may cost a device, and what neither can take from it (29.12.2026).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hourOf, relayOrder, topic } from '../../../src/shared/link/find/roots.ts';
import { ALL, bytes, hello, MINUTE, Net, pair, SECOND, type FakeRelay } from './find-net.ts';

const good = (list: { host: string; state: string }[]): string[] => list.filter((one) => one.state === 'good').map((one) => one.host);
const tell = (relay: FakeRelay, device: string, text: string): void => { for (const conn of [...relay.conns]) if (conn.device === device) conn.on.text(text); };
const event = (name: string, size: number): unknown => ({ kind: 21059, tags: [['p', name]], content: 'A'.repeat(size) });

test('a stranger with huge events ends no line: his topic is given up there, the others are still heard', async () => {
  const net = new Net(3);
  const listens = net.finder('b');
  const { a, b } = pair(net.finder('a'), listens);
  const door = bytes(32);
  listens.way({ root: door, mine: b.place, takes: ALL, read: () => {} });
  await net.time.advance(3 * SECOND);
  const name = await topic(door, hourOf(Math.floor(net.time.at / SECOND)));
  const lines = net.relays.map((relay) => [...relay.conns].find((one) => one.device === 'b'));
  for (let round = 0; round < 40; round++) {
    for (const relay of net.relays) relay.pass(name, event(name, 1_000_000), 'b');
    await net.time.advance(100);
  }
  await net.time.advance(MINUTE);
  net.relays.forEach((relay, at) => {
    assert.equal(relay.asked.filter((one) => one.device === 'b').at(-1)!.topics.includes(name), false, 'still asks for it');
    assert.equal([...relay.conns].find((one) => one.device === 'b'), lines[at], 'the line was cut');
  });
  void a.way.send(hello());
  await net.time.advance(3 * SECOND);
  assert.equal(b.heard.length, 1);
  net.stop();
});

test('a relay that talks without being asked is left for ten minutes, and the next one stands in for it', async () => {
  const net = new Net();
  const finder = net.finder('b');
  const { b } = pair(net.finder('a'), finder);
  const order = await relayOrder(b.place, net.hosts);
  const first = net.relay(order[0]!);
  await net.time.advance(3 * SECOND);
  for (let i = 0; i < 100; i++) tell(first, 'b', JSON.stringify(['NOTICE', 'hello']));
  await net.time.advance(5 * SECOND);
  assert.deepEqual(good(finder.state().listens[0]!), order.slice(0, 3), 'a few words do no harm');
  for (let i = 0; i < 600; i++) tell(first, 'b', i % 2 ? 'no json' : JSON.stringify(['EVENT', 'x', event('f'.repeat(64), 10)]));
  await net.time.advance(5 * MINUTE);
  assert.deepEqual(good(finder.state().listens[0]!), order.slice(1, 4));
  await net.time.advance(6 * MINUTE);
  assert.deepEqual(good(finder.state().listens[0]!), order.slice(0, 3));
  net.stop();
});

test('a relay that fills every topic is left until the hour is over', async () => {
  const net = new Net(4);
  const finder = net.finder('b');
  const mine = bytes(32);
  for (let i = 0; i < 14; i++) finder.way({ root: bytes(32), mine, takes: ALL, read: () => {} });
  await net.time.advance(3 * SECOND);
  const relay = net.relay((await relayOrder(mine, net.hosts))[0]!);
  for (const name of relay.asked.at(-1)!.topics) tell(relay, 'b', JSON.stringify(['EVENT', 'x', event(name, 1_000_000)]));
  await net.time.advance(20 * MINUTE);
  assert.equal(relay.conns.size, 0);
  await net.time.advance(45 * MINUTE);
  assert.equal(relay.conns.size, 1);
  net.stop();
});

test('a relay that takes no event, in words nobody knows, is passed over for the next', async () => {
  const net = new Net();
  const { a, b } = pair(net.finder('a'), net.finder('b'));
  const order = await relayOrder(b.place, net.hosts);
  await net.time.advance(3 * SECOND);
  for (const host of order.slice(0, 5)) if (host !== order[1]) net.relay(host).refuses = 'not in the mood';
  void a.way.send(hello());
  await net.time.advance(5 * SECOND);
  for (const host of order.slice(5, 9)) assert.equal(net.relay(host).sent.length, 1, host);
  assert.equal(b.heard.length, 1);
  net.stop();
});

test('a request has a new name on every connection and at every relay', async () => {
  const net = new Net(3);
  const finder = net.finder('b');
  pair(net.finder('a'), finder);
  await net.time.advance(3 * SECOND);
  const names = (): string[] => net.relays.map((relay) => relay.asked.filter((one) => one.device === 'b').at(-1)!.name);
  const before = names();
  finder.renew();
  await net.time.advance(3 * SECOND);
  assert.equal(new Set([...before, ...names()]).size, 6);
  net.stop();
});

test('a dial that never ends is given up after ten seconds', async () => {
  const net = new Net();
  const finder = net.finder('b');
  const { b } = pair(net.finder('a'), finder);
  const order = await relayOrder(b.place, net.hosts);
  const first = net.relay(order[0]!);
  first.silent = true;
  const mine = () => [...first.dialing].filter((one) => one.device === 'b').length; // the other side may dial the same relay
  await net.time.advance(5 * SECOND);
  assert.deepEqual(good(finder.state().listens[0]!), order.slice(1, 4));
  assert.equal(mine(), 1);
  await net.time.advance(6 * SECOND);
  assert.equal(mine(), 0);
  net.stop();
});
