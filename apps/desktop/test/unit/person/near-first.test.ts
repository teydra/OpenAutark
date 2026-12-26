// The first other device on this network, twice on the same PC. Real lists, links and discovery; the clock and the network
// belong to the test. Owns: when the questions go out and which device each one finds. Never: opens a real socket.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectSecure } from '../../../src/runtime/devices/channel.ts';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { Links, type LinksDeps, type Way } from '../../../src/runtime/person/links.ts';
import { Near, NEAR_PORT } from '../../../src/runtime/person/near.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import { withChance, type StillSocket } from '../../link-vectors/fixed-chance.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { BEGIN, joins, meet, pc, removes, type Pc } from './pcs.ts';
import { fakeTimers } from './timers.ts';

const ready = () => new Promise<void>((resolve) => { setImmediate(resolve); });

function network() {
  const time = fakeTimers(BEGIN);
  const clock = { now: time.now } as LinksDeps['clock'];
  const sockets: StillSocket[] = [];

  async function listen(one: Pc, address: string) {
    const { store, speaker } = one;
    const ways: Way[] = [];
    const links: Links = new Links({
      store, speaker, notes: new Notes(store.notes), clock, timers: time.timers, ways,
      card: () => ({ name: 'PC', kind: 'pc' }), sign: (data) => fromB64url(speaker.sign(data)),
      changed: () => links.tell(), noted: () => undefined, others: () => undefined,
    });
    const self = fingerprintOf(fromB64url(one.me));
    const found: string[] = [];
    const near = new Near({ clock, timers: time.timers, may: async () => true, bind: address, targets: () => ['127.0.0.255'] }, {
      self, long: Promise.resolve('the same person'), known: () => links.known(),
      found: (fp) => { found.push(fp); }, incoming: async () => false,
    });
    ways.push(near.way);
    links.reach();
    await ready();
    assert.equal(sockets.length, 2);
    const answers = sockets.shift()!;
    const asks = sockets.shift()!;
    return { self, found, links, near, answers, asks, address, stop: () => { near.stop(); links.stop(); } };
  }

  const run = (work: () => Promise<void>) => withChance({ port: 50_123, socket: (made) => sockets.push(made), dialled: () => assert.fail('discovery only') }, work);
  return { time, listen, run };
}

test('alone it asks nothing; each time a first device joins, both find each other in under a second', async (t) => {
  const { time, listen, run } = network();
  const first = await pc(t, 'Office');
  await first.speaker.begin();
  await run(async () => {
    const office = await listen(first, '127.0.0.2');
    assert.ok(office.near.places().length, 'it can still take a request to join');
    time.run(2_000);
    office.near.refresh();
    time.run(2_000);
    assert.equal(office.asks.sent.length, 0);
    assert.equal(time.waiting(), 0);

    for (const [name, staysForRetry] of [['Laptop', true], ['Desk', false]] as const) {
      const newer = await pc(t, name);
      assert.equal(await joins(newer, first), 'in');
      const began = time.now();
      const before: number = office.asks.sent.length;
      office.links.tell();
      const next = await listen(newer, '127.0.0.3');
      time.run(50);
      office.links.reach();
      office.links.reach();
      time.run(50);
      assert.equal(office.asks.sent.length, before + 1);
      assert.equal(next.asks.sent.length, 1);

      // Only the question of the PC that stayed gets through, and the answer that comes back to it.
      next.answers.hears(office.asks.sent[before]!.bytes, { address: office.address, port: 60_000 });
      assert.equal(next.answers.sent.length, 1);
      office.asks.hears(next.answers.sent[0]!.bytes, { address: next.address, port: NEAR_PORT });
      assert.ok(next.found.length === 1 && next.found[0] === office.self);
      assert.equal(office.found.length, 1);
      assert.ok(office.found.shift() === next.self);
      assert.ok(time.now() - began < 1_000);

      if (staysForRetry) {
        time.run(900);
        assert.equal(office.asks.sent.length, before + 2);
        assert.ok(office.asks.sent[before]!.bytes.equals(office.asks.sent[before + 1]!.bytes));
      }
      next.stop();
      newer.speaker.leave();
      meet(newer, first);
      office.links.tell();
      time.run(100);
      assert.equal(office.links.known().length, 0);
      assert.equal(time.waiting(), 0, 'not even a second question still waits');
      time.run(2_000);
      assert.equal(office.asks.sent.length, before + (staysForRetry ? 2 : 1));
    }
    office.stop();
  });
});

test('as soon as the last device has heard its removal, the next one is the first again', async (t) => {
  const { time, listen, run } = network();
  const first = await pc(t, 'Office');
  const old = await pc(t, 'Laptop');
  const next = await pc(t, 'Desk');
  await first.speaker.begin();
  assert.equal(await joins(old, first), 'in');
  await run(async () => {
    const office = await listen(first, '127.0.0.2');
    time.run(100);
    const [mine, theirs] = socketPair();
    const accepted = office.links.answer(theirs, 'meeting');
    const channel = await connectSecure(mine, {
      deviceId: 'my-id', publicKey: fromB64url(old.me), sign: (data) => fromB64url(old.speaker.sign(data)),
    }, office.self);
    assert.ok(await accepted);
    const notice = new Promise<void>((resolve) => {
      channel.onMessage((message) => { if ((message as { t: string }).t === 'notice') resolve(); });
    });
    const closed = new Promise<void>((resolve) => { channel.onClose(() => resolve()); });
    assert.equal(typeof removes(first, old.me), 'object');
    office.links.tell();
    time.run(100);
    await notice;
    assert.equal(office.links.known().length, 1, 'it still has to reach this one');
    channel.send({ t: 'heard', v: 1 });
    await closed;
    assert.equal(office.links.known().length, 0);
    assert.equal(office.asks.sent.length, 1);
    assert.equal(await joins(next, first), 'in');
    office.links.tell();
    time.run(100);
    assert.equal(office.asks.sent.length, 2, 'before the old retry or the end of the rest');
    office.stop();
  });
});

test('the second question checks again whether there is anybody to find', async () => {
  const time = fakeTimers(BEGIN);
  const sockets: StillSocket[] = [];
  let known = ['another device'];
  await withChance({ port: 50_123, socket: (made) => sockets.push(made) }, async () => {
    const near = new Near({ clock: { now: time.now } as LinksDeps['clock'], timers: time.timers, may: async () => true, targets: () => ['127.0.0.255'] }, {
      self: 'this device', long: Promise.resolve('the same person'), known: () => known, found: () => undefined, incoming: async () => false,
    });
    await ready();
    assert.equal(sockets[1]!.sent.length, 1);
    known = [];
    time.run(1_000);
    assert.equal(sockets[1]!.sent.length, 1);
    assert.equal(time.waiting(), 0);
    near.stop();
  });
});
