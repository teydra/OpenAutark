// A PC whose company rests (shared/model/company-rest.ts) and the own PCs around it: its goodbye says that it rests and the
// word is kept while it is away; a PC that has something for an own PC whose app is closed asks its helper with a marked
// wake (devices/wake.ts startResting), and the helper's answer alone decides: a resting company starts, one a person closed
// stays closed – also when the goodbye never came. rest-wake.ts asks at once, again after each pause while nobody answers or
// the start still runs, and stops when that PC is back or says that it was closed. The due wakes of an agent that runs on a
// PC that is away ask it (devices/sync/wakes.ts), also when their hand-over fails because it left.
// Owns: these assertions only. Never: network, a helper process, real timers.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { awayOf, storedAway } from '../../../src/runtime/devices/away.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { PAUSES, wakeResting } from '../../../src/runtime/devices/rest-wake.ts';
import { wakeKey, type Asked, type Waker } from '../../../src/runtime/devices/wake.ts';
import { byItself, wakeFpOf } from '../../../src/runtime/devices/wake-sign.ts';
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

/** A played meeting server where the helper of `node` waits: `rests` is what its run-state.json says; `seen`: each wake, with its mark or without. */
function helperOf(node: Node, rests = true) {
  const { pub } = wakeKey(node.db);
  const seen: Array<'marked' | 'unmarked'> = [];
  const waker: Waker = {
    find: async () => [{ fp: wakeFpOf(pub), pub, box: b64url(randomBytes(32)) }],
    request: async (_fp, _box, body) => {
      seen.push(byItself(body) ? 'marked' : 'unmarked');
      return byItself(body) && !rests ? { ok: false, error: { code: 'closed', message: 'closed' } } : { ok: true };
    },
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

test('startResting: an own PC that is away is asked through its helper, marked – not one that is here, taken out or an employee\'s', async () => {
  const { low, high } = await linkedPair();
  low.mesh.start(); // announces its wake key
  await settle();
  const { waker, seen } = helperOf(low);
  high.mesh.setWaker(waker);
  assert.equal(await high.mesh.startResting(idOf(low)), 'left', 'still linked');
  await hangUp(high, low); // without a goodbye: whether it rests, only its helper knows
  assert.equal(await high.mesh.startResting(idOf(low)), 'taken');
  assert.deepEqual(seen, ['marked'], 'one wake to its helper, and it says that no person asked');
  await high.mesh.wake(idOf(low));
  assert.deepEqual(seen, ['marked', 'unmarked'], 'a person\'s Start button says nothing of the kind');
  high.mesh.setWaker({ ...waker, find: async () => [] });
  assert.equal(await high.mesh.startResting(idOf(low)), 'unreached', 'no helper there: off, asleep, or not yet at rest');
  high.mesh.setWaker(waker);
  high.mesh.revoke(idOf(low));
  assert.equal(await high.mesh.startResting(idOf(low)), 'left', 'taken out of the company while it rested: nothing starts it any more');
  assert.equal(seen.length, 2);

  const { a, b } = await linkedPair({ personOfTower: 'pe_1' });
  b.mesh.start();
  await settle();
  const theirs = helperOf(b);
  a.mesh.setWaker(theirs.waker);
  await b.mesh.bye('quit', true);
  await hangUp(a, b);
  assert.equal(await a.mesh.startResting(idOf(b)), 'left', 'an employee\'s PC is not mine to start');
  assert.deepEqual(theirs.seen, []);
});

test('startResting: its helper says that a person closed it – it stays closed, whatever its last goodbye was; a person starts it all the same', async () => {
  for (const goodbye of [true, undefined] as const) {
    const { low, high } = await linkedPair();
    low.mesh.start();
    await settle();
    const { waker, seen } = helperOf(low, false);
    high.mesh.setWaker(waker);
    await low.mesh.bye('quit', goodbye); // true: it said "I rest", and then the rest turned into the person's quit
    await hangUp(high, low);
    assert.equal(await high.mesh.startResting(idOf(low)), 'left');
    await high.mesh.wake(idOf(low));
    assert.deepEqual(seen, ['marked', 'unmarked']);
  }
});

/** The services rest-wake.ts reads, with one PC whose state the test sets; `answer`: what comes of each ask. */
function closedPc(t: TestContext, answer: Asked | 'no way' = 'taken') {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pc = { online: false, caps: { wakeKey: 'key' } as Device['caps'], answer, asks: 0 };
  const s = {
    devices: {
      online: () => pc.online,
      list: () => [{ id: 'dev_low', caps: pc.caps }],
      ...(answer === 'no way' ? {} : { startResting: async () => { pc.asks++; return pc.answer; } }),
    },
    log: { info() {} },
  } as unknown as RuntimeServices;
  return { pc, s, tick: (ms: number) => t.mock.timers.tick(ms) };
}
/** What was asked last has its answer (setTimeout is played in these tests). */
const answered = () => new Promise((resolve) => setImmediate(resolve));

test('it is asked at once and again after each pause, the last one repeating – more to do for it asks no faster', async (t) => {
  const { pc, s, tick } = closedPc(t, 'unreached');
  wakeResting(s, 'dev_low');
  wakeResting(s, 'dev_low');
  assert.equal(pc.asks, 1);
  let asks = 1;
  for (const pause of [...PAUSES, PAUSES.at(-1)!]) {
    await answered();
    tick(pause - 1);
    wakeResting(s, 'dev_low');
    assert.equal(pc.asks, asks, `not before ${pause} ms`);
    tick(1);
    assert.equal(pc.asks, ++asks, `again after ${pause} ms`);
  }
});

test('it stops when that PC is back, and starts anew for the next rest', async (t) => {
  const { pc, s, tick } = closedPc(t);
  wakeResting(s, 'dev_low');
  await answered();
  pc.online = true;
  tick(PAUSES[0]!);
  assert.equal(pc.asks, 1, 'back: nothing more is asked');
  pc.online = false;
  tick(60 * 60_000);
  assert.equal(pc.asks, 1, 'and nothing waits in the background');
  wakeResting(s, 'dev_low');
  assert.equal(pc.asks, 2, 'the next rest is asked anew');
});

test('a company a person closed is asked once and then left alone, until there is something new for it', async (t) => {
  const { pc, s, tick } = closedPc(t, 'left');
  wakeResting(s, 'dev_low');
  await answered();
  tick(60 * 60_000);
  assert.equal(pc.asks, 1, 'its helper said so: no second ask');
  pc.answer = 'taken'; // a person opened it meanwhile and it went to rest, which nobody told this PC
  wakeResting(s, 'dev_low');
  await answered();
  assert.equal(pc.asks, 2, 'the next thing for it asks again');
  pc.answer = 'left'; // it did not start, and a person closed it there
  tick(PAUSES[0]!);
  await answered();
  tick(60 * 60_000);
  assert.equal(pc.asks, 3);
});

test('without a way to start it, or without a helper of its own, nothing happens', (t) => {
  const { pc, s, tick } = closedPc(t, 'no way');
  wakeResting(s, 'dev_low');
  tick(60 * 60_000);
  assert.equal(pc.asks, 0);
  t.mock.timers.reset();
  const old = closedPc(t);
  old.pc.caps = {};
  wakeResting(old.s, 'dev_low');
  old.tick(60 * 60_000);
  assert.equal(old.pc.asks, 0);
});

/** A and E are my own PCs, Martin runs on E. `says`: how A sees E from now on (away at first, unless `online`); `answer`: what comes of each ask. */
async function apart(online = false, answer: Asked = 'taken') {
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
  if (!online) { net.part(a, e); await synced(); }
  const devices = a.h.services.devices as RuntimeServices['devices'] & { startResting?: (id: string) => Promise<Asked> };
  const [list, isOnline] = [devices.list.bind(devices), devices.online.bind(devices)];
  const asked: string[] = [];
  let status: Device['status'] = online ? 'online' : 'offline';
  devices.list = () => list().map((device) => (device.id === 'dev_e' ? { ...device, status, caps: { ...device.caps, wakeKey: 'key' } } : device));
  devices.online = (id) => (id === 'dev_e' ? status === 'online' : isOnline(id));
  devices.startResting = async (id) => { asked.push(id); return answer; };
  const wake = () => a.h.wakes.wake({ agentId: 'ag_martin', reason: 'task', dueAt: a.h.clock.now() });
  const says = (next: Device['status']) => { status = next; a.h.bus.emit('device.upserted', devices.list().find((device) => device.id === 'dev_e')!); };
  return { a, devices, asked, wake, says };
}

test('a due wake of an agent that runs on a PC that is away asks that PC to start and waits here until it is back', async () => {
  const { a, asked, wake } = await apart();
  wake();
  a.sync.wakes.handOver('ag_martin');
  a.sync.wakes.handOver('ag_martin');
  await synced();
  assert.deepEqual(asked, ['dev_e'], 'asked once');
  assert.equal(a.h.wakes.list('ag_martin').length, 1);
});

test('a PC that leaves while a wake for it is still here is asked to start for it, once; without one it may rest', async () => {
  const { asked, wake, says } = await apart(false, 'left');
  says('online');
  says('offline');
  assert.deepEqual(asked, [], 'nothing is there for it');
  says('online');
  wake(); // due while it says goodbye: the hand-over fails
  await synced();
  assert.deepEqual(asked, [], 'it is still here');
  says('offline');
  await synced();
  assert.deepEqual(asked, ['dev_e'], 'offline without a word is enough: its helper knows whether it rests');
  says('offline');
  await synced();
  assert.deepEqual(asked, ['dev_e'], 'its late goodbye or another version is news about it, not a new reason to ask');
  says('online');
  says('offline');
  await synced();
  assert.deepEqual(asked, ['dev_e', 'dev_e'], 'it was here and left again: it may rest now');
});

test('a hand-over that fails because that PC left asks it to start, though its going was announced before the wakes were back here', async () => {
  const { a, devices, asked, wake, says } = await apart(true);
  const call = devices.call.bind(devices);
  devices.call = (async (id: string, method: string, params: unknown) => {
    if (id !== 'dev_e') return call(id, method, params);
    says('offline'); // its link closes under the hand-over
    throw new Error('closed');
  }) as typeof devices.call;
  wake();
  a.sync.wakes.handOver('ag_martin');
  assert.deepEqual(asked, []);
  await synced();
  assert.deepEqual(asked, ['dev_e']);
  assert.equal(a.h.wakes.list('ag_martin').length, 1, 'and the wake is still here');
});
