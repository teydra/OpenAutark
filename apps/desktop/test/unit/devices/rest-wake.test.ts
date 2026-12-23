// A PC whose company rests (shared/model/company-rest.ts) and the own PCs around it: its goodbye says that it rests and the
// word is kept while it is away; only such a PC is started by another one, only an own one, only through its helper
// (devices/wake.ts startResting); and rest-wake.ts asks at once, again after each pause, and stops when that PC is back or
// no longer rests. The due wakes of an agent that runs on a resting PC start it (devices/sync/wakes.ts), those for a PC a
// person closed do not.
// Owns: these assertions only. Never: network, a helper process, real timers.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { awayOf, storedAway } from '../../../src/runtime/devices/away.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { PAUSES, wakeResting } from '../../../src/runtime/devices/rest-wake.ts';
import { wakeKey, type Waker } from '../../../src/runtime/devices/wake.ts';
import { wakeFpOf } from '../../../src/runtime/devices/wake-sign.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { agent } from '../chat/harness.ts';
import { idOf, linkedPair, settle, statusOf } from './mesh-nodes.ts';
import { link, makePc, Net, settle as synced } from './sync-net.ts';

type Node = Awaited<ReturnType<typeof linkedPair>>['a'];
const awayOn = (node: Node, other: Node) => node.mesh.list().find((device) => device.id === idOf(other))?.away;
/** The app over there ends: its link closes. */
const hangUp = async (node: Node, other: Node) => { (await node.mesh.connect(idOf(other))).channel.close(); await settle(); };

/** A played meeting server where the helper of `node` waits and takes every wake. */
function helperOf(node: Node) {
  const { pub } = wakeKey(node.db);
  const seen: string[] = [];
  const waker: Waker = {
    find: async () => [{ fp: wakeFpOf(pub), pub, box: b64url(randomBytes(32)) }],
    request: async (fp) => { seen.push(fp); return { ok: true }; },
  };
  return { waker, seen };
}

test('the goodbye of a resting PC: the other one keeps that it rests until the link is back', async () => {
  const { low, high } = await linkedPair();
  await low.mesh.bye('quit', true);
  assert.deepEqual(awayOn(high, low), { reason: 'quit', at: high.clock.now(), rests: true });
  await hangUp(high, low);
  assert.equal(statusOf(high, low), 'offline');
  assert.equal(awayOn(high, low)?.rests, true, 'kept while it is away');
  low.timers.fire();
  await settle();
  assert.equal(statusOf(high, low), 'online');
  assert.equal(awayOn(high, low), undefined, 'gone once the link is back');
});

test('only a deliberate end can be a rest; anything but true is dropped', () => {
  assert.deepEqual(awayOf({ reason: 'quit', rests: true }, 1), { reason: 'quit', at: 1, rests: true });
  assert.deepEqual(awayOf({ reason: 'quit' }, 1), { reason: 'quit', at: 1 });
  assert.deepEqual(awayOf({ reason: 'update', rests: true }, 1), { reason: 'update', at: 1 });
  assert.deepEqual(storedAway({ reason: 'quit', at: 7, rests: true }), { reason: 'quit', at: 7, rests: true });
  assert.deepEqual(storedAway({ reason: 'quit', at: 7, rests: 'yes' }), { reason: 'quit', at: 7 });
});

test('a PC announces that its version starts resting PCs', async () => {
  const { a, b } = await linkedPair();
  a.mesh.start();
  await settle();
  assert.equal(b.mesh.list().find((device) => device.id === idOf(a))?.caps.restWakes, true);
});

test('startResting: an own PC that rests is started through its helper – not one that is here, closed by a person or an employee\'s', async () => {
  const { low, high } = await linkedPair();
  low.mesh.start(); // announces its wake key
  await settle();
  const { waker, seen } = helperOf(low);
  high.mesh.setWaker(waker);
  await low.mesh.bye('quit', true);
  assert.equal(await high.mesh.startResting(idOf(low)), false, 'still linked');
  await hangUp(high, low);
  assert.equal(await high.mesh.startResting(idOf(low)), true);
  assert.equal(seen.length, 1, 'one wake to its helper');
  high.mesh.revoke(idOf(low));
  assert.equal(await high.mesh.startResting(idOf(low)), false, 'taken out of the company while it rested: nothing starts it any more');
  assert.equal(seen.length, 1);

  const closed = await linkedPair();
  closed.low.mesh.start();
  await settle();
  const second = helperOf(closed.low);
  closed.high.mesh.setWaker(second.waker);
  await closed.low.mesh.bye('quit');
  await hangUp(closed.high, closed.low);
  assert.equal(await closed.high.mesh.startResting(idOf(closed.low)), false, 'a person closed it: it stays closed');
  assert.deepEqual(second.seen, []);

  const { a, b } = await linkedPair({ personOfTower: 'pe_1' });
  b.mesh.start();
  await settle();
  const theirs = helperOf(b);
  a.mesh.setWaker(theirs.waker);
  await b.mesh.bye('quit', true);
  await hangUp(a, b);
  assert.equal(await a.mesh.startResting(idOf(b)), false, 'an employee\'s PC is not mine to start');
  assert.deepEqual(theirs.seen, []);
});

/** The services rest-wake.ts reads, with one PC whose state the test sets. */
function resting(t: TestContext, takes: boolean | 'no way' = true) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pc = { online: false, away: { reason: 'quit', at: 1, rests: true } as Device['away'], asks: 0 };
  const s = {
    devices: {
      online: () => pc.online,
      list: () => [{ id: 'dev_low', away: pc.away }],
      ...(takes === 'no way' ? {} : { startResting: async () => { pc.asks++; return takes; } }),
    },
    log: { info() {} },
  } as unknown as RuntimeServices;
  return { pc, s, tick: (ms: number) => t.mock.timers.tick(ms) };
}

test('it is asked at once and again after each pause, the last one repeating – more to do for it asks no faster', (t) => {
  const { pc, s, tick } = resting(t, false);
  wakeResting(s, 'dev_low');
  wakeResting(s, 'dev_low');
  assert.equal(pc.asks, 1);
  let asks = 1;
  for (const pause of [...PAUSES, PAUSES.at(-1)!]) {
    tick(pause - 1);
    wakeResting(s, 'dev_low');
    assert.equal(pc.asks, asks, `not before ${pause} ms`);
    tick(1);
    assert.equal(pc.asks, ++asks, `again after ${pause} ms`);
  }
});

test('it stops when that PC is back or no longer rests, and starts anew for the next rest', (t) => {
  const { pc, s, tick } = resting(t);
  wakeResting(s, 'dev_low');
  pc.online = true;
  tick(PAUSES[0]!);
  assert.equal(pc.asks, 1, 'back: nothing more is asked');
  pc.online = false;
  tick(60 * 60_000);
  assert.equal(pc.asks, 1, 'and nothing waits in the background');
  wakeResting(s, 'dev_low');
  assert.equal(pc.asks, 2, 'the next rest is asked anew');
  pc.away = { reason: 'quit', at: 2 };
  tick(60 * 60_000);
  assert.equal(pc.asks, 2, 'a person closed it meanwhile: it is left alone');
  wakeResting(s, 'dev_low');
  assert.equal(pc.asks, 2);
});

test('without a way to start it nothing happens', (t) => {
  const { pc, s, tick } = resting(t, 'no way');
  wakeResting(s, 'dev_low');
  tick(60 * 60_000);
  assert.equal(pc.asks, 0);
});

/** A and E are my own PCs, Martin runs on E; then E goes away as `away` says. */
async function apart(away: Device['away']) {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  const martin = agent('ag_martin', 'Martin', { createdAt: a.h.clock.now() - 20_000, deviceId: 'dev_e' });
  new AgentRepo(a.h.db).save(martin);
  a.h.org.add(martin);
  link(a, e);
  await a.sync.catchUp('dev_e', undefined);
  await synced();
  if (!e.h.org.get('ag_martin')) e.h.org.add(agent('ag_martin', 'Martin'));
  net.part(a, e);
  await synced();
  const devices = a.h.services.devices as RuntimeServices['devices'] & { startResting?: (id: string) => Promise<boolean> };
  const list = devices.list.bind(devices);
  const asked: string[] = [];
  const pc = { away };
  devices.list = () => list().map((device) => (device.id === 'dev_e' ? { ...device, status: 'offline', away: pc.away } : device));
  devices.startResting = async (id) => { asked.push(id); return true; };
  const wake = () => a.h.wakes.wake({ agentId: 'ag_martin', reason: 'task', dueAt: a.h.clock.now() });
  return { a, pc, asked, wake };
}

test('a due wake of an agent that runs on a resting PC starts it; one for a PC a person closed waits', async () => {
  const rests = await apart({ reason: 'quit', at: 1, rests: true });
  rests.wake();
  rests.a.sync.wakes.handOver('ag_martin');
  rests.a.sync.wakes.handOver('ag_martin');
  assert.deepEqual(rests.asked, ['dev_e'], 'asked once');
  assert.equal(rests.a.h.wakes.list('ag_martin').length, 1, 'and the wake waits here until that PC is back');

  const closed = await apart({ reason: 'quit', at: 1 });
  closed.wake();
  closed.a.sync.wakes.handOver('ag_martin');
  assert.deepEqual(closed.asked, []);
});

test('a PC that goes to rest while a wake for it is still here is started for it; without one it may rest', async () => {
  const { a, pc, asked, wake } = await apart({ reason: 'quit', at: 1, rests: true });
  const gone = () => a.h.bus.emit('device.upserted', a.h.services.devices.list().find((device) => device.id === 'dev_e')!);
  gone();
  assert.deepEqual(asked, [], 'nothing is there for it');
  pc.away = undefined; // its goodbye is still on the way
  wake();
  a.sync.wakes.handOver('ag_martin');
  gone();
  assert.deepEqual(asked, [], 'offline without a word: it may be off');
  pc.away = { reason: 'quit', at: 2, rests: true };
  gone();
  assert.deepEqual(asked, ['dev_e']);
});
