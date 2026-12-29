// Two PCs of one list find each other over the public relays (rendezvous/meet.ts, pair-way.ts), with no server of ours anywhere:
// at the start, after a dropped link and another network, both ways at once; and who gets no way at all.

import test from 'node:test';
import assert from 'node:assert/strict';
import { MINUTE, Net, SECOND } from '../link/find-net.ts';
import { idOf, linkedBoth, linkedPair, type Node } from './mesh-nodes.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import type { CompanyWaysDeps } from '../../../src/runtime/devices/rendezvous/meet.ts';
import { socketPair } from './socket-pair.ts';
import { Air, onRelays, type Found } from './ways-rig.ts';

interface Two { net: Net; air: Air; low: Node; high: Node; lows: Found; highs: Found; both(): boolean }
/** Two PCs that stand in each other's list, their addresses dead; `highOff`: the second is not there yet. */
async function two(more: { low?: Partial<CompanyWaysDeps>; high?: Partial<CompanyWaysDeps>; highOff?: boolean } = {}): Promise<Two> {
  const { low, high } = await linkedPair({ connectOnPair: false });
  low.down = high.down = true;
  const net = new Net(), air = new Air();
  const lows = onRelays(net, air, low, more.low);
  const highs = more.highOff ? undefined as unknown as Found : onRelays(net, air, high, more.high);
  return { net, air, low, high, lows, highs, both: () => linkedBoth(low, high) };
}
const record = (at: Node, other: Node) => new DevicesRepo(at.db).get(idOf(other))!;
/** What a PC sent to the relays since `from`. */
const sentBy = (net: Net, name: string, from = 0): number => net.relays.reduce((sum, relay) => sum + relay.sent.filter((one) => one.device === name && one.at >= from).length, 0);

test('both are on: one direct link, in seconds, and nothing goes on after it', async () => {
  const { net, air, low, high, lows, highs, both } = await two();
  await net.time.advance(10 * SECOND);
  assert.ok(both());
  assert.equal(air.opened.length, 1);
  assert.ok(lows.ways.known(record(low, high)) && highs.ways.known(record(high, low)));
  assert.equal(low.mesh.list().find(({ id }) => id === idOf(high))?.via, 'rtc');
  await net.time.advance(MINUTE);
  const quiet = net.time.at;
  await net.time.advance(20 * MINUTE);
  assert.equal(sentBy(net, low.name, quiet) + sentBy(net, high.name, quiet), 0);
  assert.equal(air.opened.length, 1);
  net.stop();
});

test('the other one comes hours later: they link when it is there', async () => {
  const { net, air, low, high, both } = await two({ highOff: true });
  await net.time.advance(5 * 60 * MINUTE);
  assert.equal(both(), false);
  onRelays(net, air, high);
  await net.time.advance(10 * SECOND);
  assert.ok(both());
  assert.equal(air.opened.length, 1);
  net.stop();
});

test('the link drops, and one of them stands in another network: they link again', async () => {
  const { net, air, both, lows } = await two();
  await net.time.advance(10 * SECOND);
  air.opened[0]!.cut();
  await net.time.advance(SECOND / 10);
  assert.equal(both(), false);
  lows.finding.renew();
  await net.time.advance(15 * SECOND);
  assert.ok(both());
  assert.equal(air.opened.length, 2);
  net.stop();
});

test('only one of them hears that the link is gone: the other finds its own dead and takes the new one', async () => {
  const { net, air, low, high, both } = await two();
  await net.time.advance(10 * SECOND);
  const [slept, heard] = air.opened[0]!.by === low.name ? [low, high] : [high, low]; // who dials is the smaller `f`, not the smaller id
  slept.mesh.answers = async () => false; // the ping over the dead link runs out (real seconds, so it is said here)
  air.opened[0]!.asleep();
  await net.time.advance(SECOND / 10);
  assert.ok(slept.mesh.online(idOf(heard)) && !heard.mesh.online(idOf(slept)));
  await net.time.advance(15 * SECOND);
  assert.ok(both());
  assert.equal(air.opened.length, 2);
  net.stop();
});

test('an address and WebRTC at the same moment: one link stays, the same on both sides', async () => {
  const at = (name: string): string[] => [`http://192.168.1.${name === 'Laptop' ? 11 : 12}:47811`];
  const open = (to: () => Node) => async (address: string) => {
    if (!at(to().name).includes(address)) throw new Error('unreachable');
    const [mine, theirs] = socketPair();
    void to().mesh.accept(theirs).catch(() => undefined);
    return mine;
  };
  const pcs: { low?: Node; high?: Node } = {};
  const more = (own: 'low' | 'high', other: 'low' | 'high'): Partial<CompanyWaysDeps> => ({ addresses: () => at(pcs[own]!.name), dial: open(() => pcs[other]!) });
  const made = await linkedPair({ connectOnPair: false });
  Object.assign(pcs, { low: made.low, high: made.high });
  made.low.down = made.high.down = true;
  const net = new Net(), air = new Air();
  onRelays(net, air, made.low, more('low', 'high'));
  onRelays(net, air, made.high, more('high', 'low'));
  await net.time.advance(MINUTE);
  assert.ok(linkedBoth(made.low, made.high));
  made.high.mesh.register('test.echo', async (value) => value);
  assert.deepEqual(await made.low.mesh.call(idOf(made.high), 'test.echo', { on: 'the one link' }), { on: 'the one link' });
  made.low.mesh.register('test.echo', async (value) => value);
  assert.deepEqual(await made.high.mesh.call(idOf(made.low), 'test.echo', { and: 'back' }), { and: 'back' });
  net.stop();
});

test('a removed PC gets no word and no link', async () => {
  const { net, air, low, high, both } = await two({ highOff: true });
  low.mesh.revoke(idOf(high));
  await net.time.advance(SECOND);
  const from = net.time.at;
  onRelays(net, air, high);
  await net.time.advance(10 * MINUTE);
  assert.equal(both(), false);
  assert.equal(air.opened.length, 0);
  assert.equal(sentBy(net, low.name, from), 0);
  net.stop();
});

test('finding goes off: nothing is sent and nobody listens; on again: they find each other', async () => {
  const { net, low, lows, both } = await two({});
  lows.on.is = false;
  lows.finding.look();
  await net.time.advance(MINUTE);
  assert.equal(both(), false);
  assert.ok(net.relays.every((relay) => !relay.listeners().includes(low.name)));
  lows.on.is = true;
  lows.finding.look();
  await net.time.advance(MINUTE + 10 * SECOND);
  assert.ok(both());
  net.stop();
});

test('both answer and no way opens: the sentence says so, and they keep trying without haste', async () => {
  const { net, air, low, high, lows, both } = await two();
  air.blocked = true;
  await net.time.advance(2 * MINUTE);
  assert.equal(both(), false);
  assert.ok(lows.ways.blocked(record(low, high)));
  const refused = low.mesh.call(idOf(high), 'feed.changed', {}).then(() => 'answered', (error: Error) => error.message);
  await net.time.advance(25 * SECOND);
  assert.equal(await refused, `Can't reach ${high.name}. It is on, but the two networks block each other.`);
  air.blocked = false;
  await net.time.advance(3 * MINUTE);
  assert.ok(both());
  net.stop();
});

test('a PC that is needed and says nothing is woken once a minute at most; the knock now and then never wakes it', async () => {
  const { net, low, high, lows } = await two({ highOff: true });
  const woken: string[] = [];
  low.mesh.startResting = async (id: string) => { woken.push(id); return false as never; };
  await net.time.advance(3 * 60 * MINUTE);
  assert.deepEqual(woken, []);
  lows.ways.needed(record(low, high));
  lows.ways.needed(record(low, high));
  await net.time.advance(10 * SECOND);
  assert.deepEqual(woken, [idOf(high)]);
  low.clock.advance(61 * SECOND);
  lows.ways.needed(record(low, high));
  await net.time.advance(40 * SECOND);
  assert.equal(woken.length, 2);
  net.stop();
});

