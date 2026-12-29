// Chat catch-up when a direct route dies silently: two real device meshes and sync services,
// with in-memory LAN and RTC sockets that let each PC notice a break at a different time.
// Each stranded line's notice is dropped before retry: the replacement link must catch up.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { harness, agent } from '../chat/harness.ts';
import { FakeNumbers, OWNER } from './sync-net.ts';
import { socketPair } from './socket-pair.ts';
import { fakeHost, silentLog } from './fakes.ts';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { DeviceMesh } from '../../../src/runtime/devices/mesh.ts';
import { startSync } from '../../../src/runtime/devices/sync/service.ts';
import type { DeviceSync } from '../../../src/runtime/devices/sync/pull.ts';
import { SILENT_CLOSE, type SocketLike } from '../../../src/runtime/devices/channel.ts';

type Way = 'direct' | 'rtc';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(done: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 5_000;
  while (!done()) { if (Date.now() >= end) assert.fail('timed out: ' + what); await sleep(10); }
}

/** No frames or remote closes get through after the route dies. */
function wire() {
  const pair = socketPair();
  const closers: [Array<(code?: number) => void>, Array<(code?: number) => void>] = [[], []];
  const made = {
    dead: false, lost: [0, 0] as [number, number],
    hear: (i: 0 | 1) => { for (const listener of closers[i].splice(0)) listener(SILENT_CLOSE); },
  };
  const end = (i: 0 | 1): SocketLike => ({
    ...pair[i],
    send: (data) => { if (made.dead) made.lost[i]++; else pair[i].send(data); },
    close: (code) => { if (made.dead) queueMicrotask(() => made.hear(i)); else pair[i].close(code); },
    onClose: (listener) => { closers[i].push(listener); pair[i].onClose((code) => { if (!made.dead) listener(code); }); },
  });
  return { made, ends: [end(0), end(1)] as const };
}

function handTimers() {
  const queue = new Map<number, () => void>();
  let next = 0;
  return {
    set: (fn: () => void) => { queue.set(++next, fn); return next; },
    clear: (handle: unknown) => { queue.delete(handle as number); },
    fire: () => {
      assert.equal(queue.size, 1, 'a mesh retry is armed');
      const [run] = queue.values();
      queue.clear();
      run!();
    },
  };
}

interface Pc {
  h: ReturnType<typeof harness>; address: string; identity: DeviceIdentity; id: string;
  mesh: DeviceMesh; core: DeviceSync; numbers: FakeNumbers; timers: ReturnType<typeof handTimers>;
}

class Network {
  readonly pcs: Pc[] = [];
  readonly reachable = { direct: true, rtc: true };
  readonly wires: Array<{ from: Pc; way: Way; wire: ReturnType<typeof wire>['made'] }> = [];
  open(from: Pc, to: Pc, way: Way): SocketLike {
    if (!this.reachable[way]) throw new Error('unreachable');
    const { made, ends } = wire();
    this.wires.push({ from, way, wire: made });
    void to.mesh.accept(ends[1], way === 'rtc' ? from.identity.fingerprint : undefined, way).catch(() => undefined);
    return ends[0];
  }
  kill(way: Way): void {
    this.reachable[way] = false;
    for (const entry of this.wires) if (entry.way === way) entry.wire.dead = true;
  }
  /** This PC's keepalive cuts only its end. */
  hears(pc: Pc): void { for (const { from, wire } of this.wires) if (wire.dead) wire.hear(from === pc ? 0 : 1); }
  lost(pc: Pc): number { return this.wires.reduce((sum, { from, wire }) => sum + wire.lost[from === pc ? 0 : 1], 0); }
}

async function makePc(t: TestContext, net: Network, name: string, n: number): Promise<Pc> {
  const h = harness();
  const address = 'http://10.0.0.' + n + ':47811';
  const identity = await DeviceIdentity.load({ db: h.db, host: fakeHost(), clock: h.clock, name });
  const timers = handTimers();
  const mesh = new DeviceMesh({
    db: h.db, identity, clock: h.clock, log: silentLog, bus: h.bus, timers, random: () => 0.5,
    dial: async (target) => {
      const other = net.pcs.find((entry) => entry.address === target);
      if (!other) throw new Error('unreachable');
      return net.open(pc, other, 'direct');
    },
  });
  mesh.updateSelf({ addresses: [address] });
  const numbers = new FakeNumbers(h.bus, { user: 1, device: n });
  numbers.know({ list: 'users', entry: OWNER });
  h.org.add(agent('ag_mara', 'Mara', {}));
  Object.assign(h.services, { numbers, devices: mesh });
  const phases: string[] = [];
  const sync = startSync({ s: h.services, mesh, lap: name => phases.push(name) });
  assert.deepEqual(phases, ['prepare', 'tables', 'deletions', 'listeners', 'firstLook', 'wakes', 'lists', 'links']);
  t.after(async () => { sync.stop(); mesh.close(); await h.scheduler.stop(); });
  assert.ok(sync.core);
  const pc: Pc = { h, address, identity, id: identity.deviceId, mesh, numbers, timers, core: sync.core };
  h.scheduler.start();
  net.pcs.push(pc);
  return pc;
}

const via = (pc: Pc, other: Pc) => pc.mesh.list().find(({ id }) => id === other.id)?.via;

async function pair(t: TestContext, first: Way) {
  const net = new Network();
  net.reachable.direct = first === 'direct';
  const a = await makePc(t, net, 'Laptop', 1), b = await makePc(t, net, 'Tower', 2);
  for (const [pc, other] of [[a, b], [b, a]] as const) {
    for (const [n, one, name] of [[1, a, 'Laptop'], [2, b, 'Tower']] as const) {
      pc.numbers.know({ list: 'devices', entry: { n, user: 1, kind: 'pc', name, key: one.mesh.selfInfo().pub, commOnly: false, addedAt: 1 } });
    }
    pc.mesh.setMeeting({ rtc: async (target) => {
      assert.equal(target.fingerprint, other.identity.fingerprint);
      return net.open(pc, other, 'rtc');
    } });
  }
  a.mesh.add(b.mesh.selfInfo(), { side: 'inviter' });
  b.mesh.add(a.mesh.selfInfo(), { side: 'joiner' });
  const both = (way: Way) => via(a, b) === way && via(b, a) === way && a.mesh.online(b.id) && b.mesh.online(a.id);
  await until(() => both(first), 'the first link (' + first + ')');
  for (const pc of [a, b]) pc.h.clock.advance(60_000);
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  const say = (pc: Pc, body: string): string => pc.h.chats.send({ conversationId: chat.id, authorId: 'human', authorKind: 'human', body } as never).id;
  const has = (pc: Pc, id: string): boolean => pc.h.chats.message(id) !== undefined;
  const one = say(a, 'one');
  await until(() => has(b, one), 'the first line on the other PC');
  const two = say(b, 'two');
  await until(() => has(a, two), 'the answer back');
  const links = await Promise.all([a.mesh.connect(b.id), b.mesh.connect(a.id)]);
  await until(() => !a.core.busy && !b.core.busy && links.every((link) => link.idle()), 'initial sync is quiet');

  const aEvents = a.h.of('device.upserted').length;
  const aSawOffline = () => a.h.of('device.upserted').slice(aEvents).some(({ id, status }) => id === b.id && status === 'offline');
  const intoTheDead = async (pc: Pc, body: string): Promise<string> => {
    const before = net.lost(pc), id = say(pc, body);
    await until(() => net.lost(pc) > before, 'the lost notice');
    return id;
  };
  return { net, a, b, both, say, has, intoTheDead, aSawOffline };
}

test('LAN loss: RTC catches up the PC that still trusts the dead LAN, without showing its peer offline', async (t) => {
  const { net, a, b, both, has, intoTheDead, aSawOffline } = await pair(t, 'direct');
  net.kill('direct');
  net.hears(b);
  assert.equal(b.mesh.online(a.id), false, 'B knows the LAN is gone');
  assert.equal(via(a, b), 'direct', 'A still trusts the dead LAN');
  const line = await intoTheDead(a, 'written into the dead LAN');
  assert.equal(has(b, line), false);
  b.timers.fire();
  await until(() => both('rtc'), 'both PCs on RTC');
  await until(() => has(b, line), 'the stranded line on B');
  assert.equal(aSawOffline(), false, 'A did not announce B offline during replacement');
});

test('both PCs recover their stranded lines when the LAN comes back after a failed retry', async (t) => {
  const { net, a, b, both, has, intoTheDead } = await pair(t, 'direct');
  net.kill('direct');
  net.reachable.rtc = false;
  const fromA = await intoTheDead(a, 'from A'), fromB = await intoTheDead(b, 'from B');
  assert.deepEqual([has(b, fromA), has(a, fromB)], [false, false]);
  net.hears(a);
  net.hears(b);
  assert.deepEqual([a.mesh.online(b.id), b.mesh.online(a.id)], [false, false]);
  b.timers.fire();
  await assert.rejects(b.mesh.connect(a.id), /is off or offline/);
  assert.deepEqual([has(b, fromA), has(a, fromB)], [false, false]);

  net.reachable.direct = true;
  b.timers.fire();
  await until(() => both('direct'), 'the LAN reconnected');
  await until(() => has(b, fromA) && has(a, fromB), 'both stranded lines');
});

test('RTC loss: a stranded pull follows the new LAN connection and both PCs keep syncing', async (t) => {
  const { net, a, b, both, say, has, intoTheDead, aSawOffline } = await pair(t, 'rtc');
  net.kill('rtc');
  const fromA = await intoTheDead(a, 'from A on dead RTC'), fromB = await intoTheDead(b, 'from B on dead RTC');
  assert.deepEqual([has(b, fromA), has(a, fromB)], [false, false]);
  const strandedPull = async (pc: Pc, other: Pc) => {
    const before = net.lost(pc);
    let settled = false;
    const done = pc.core.pull(other.id).finally(() => { settled = true; });
    await until(() => net.lost(pc) > before, 'the lost pull request');
    assert.equal(settled, false, 'the pull is still waiting on dead RTC');
    return { done, settled: () => settled };
  };
  const [aPull, bPull] = await Promise.all([strandedPull(a, b), strandedPull(b, a)]);

  net.reachable.direct = true;
  net.hears(b);
  await until(bPull.settled, 'B ends its old pull');
  assert.equal(await bPull.done, false, 'B heard the old route die');
  assert.equal(via(a, b), 'rtc', 'A has not heard that RTC died');
  assert.equal(aPull.settled(), false);
  b.timers.fire();
  await until(() => both('direct'), 'both PCs on LAN');
  await until(() => has(b, fromA) && has(a, fromB), 'both stranded lines');
  await until(aPull.settled, 'A finishes its pull on the new route');
  assert.equal(await aPull.done, true, "A's old pull followed the new one instead of failing");
  const next = say(a, 'next from A'), back = say(b, 'next from B');
  await until(() => has(b, next) && has(a, back), 'new messages in both directions');
  assert.equal(aSawOffline(), false, 'A did not announce B offline during replacement');
});
