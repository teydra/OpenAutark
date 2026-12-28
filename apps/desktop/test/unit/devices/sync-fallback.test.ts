// 16.1.4: what two PCs write while the link between them is dead without either knowing arrives once another way took over,
// although nobody was offline in between (mesh.ts attach 'link.up', sync/service.ts). Two PCs with the real mesh and the
// real sync wiring, over wires a test can kill without a word. A line is written only into a dead wire: each test waits until
// the wire lost its notice, so nothing but the catch-up can bring it.
// Owns: these assertions and the wires. Never: a network, or a real relay.

import { after, test } from 'node:test';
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
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import type { Device } from '../../../src/shared/model/devices.ts';

type Way = 'direct' | 'tunnel';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(done: () => boolean, what: string, ms = 10_000): Promise<void> {
  for (const from = Date.now(); !done(); await sleep(10)) if (Date.now() - from > ms) throw new Error(`timed out: ${what}`);
}

/** `lost`: the frames each end sent after it died. `hear`: that end's keepalive cuts it. */
interface Wire { ends: [SocketLike, SocketLike]; dead: boolean; lost: [number, number]; hear(end: 0 | 1): void }
/** A socket pair that can die silently (`dead`): nothing arrives any more, and no close is heard. */
function wire(): Wire {
  const pair = socketPair();
  const closers: [Array<(code?: number) => void>, Array<(code?: number) => void>] = [[], []];
  const made: Omit<Wire, 'ends'> = { dead: false, lost: [0, 0], hear: (end) => { for (const listener of closers[end].splice(0)) listener(SILENT_CLOSE); } };
  const end = (i: 0 | 1): SocketLike => ({
    ...pair[i],
    send: (data) => { if (made.dead) made.lost[i]++; else pair[i].send(data); },
    close: (code) => { if (!made.dead) pair[i].close(code); else queueMicrotask(() => made.hear(i)); }, // a real one tells its own side
    onClose: (listener) => { closers[i].push(listener); pair[i].onClose((code) => { if (!made.dead) listener(code); }); },
  });
  return Object.assign(made, { ends: [end(0), end(1)] as [SocketLike, SocketLike] });
}

function handTimers() {
  const queue = new Map<number, { fn: () => void; ms: number }>();
  let next = 0;
  return {
    set: (fn: () => void, ms: number): unknown => { queue.set(++next, { fn, ms }); return next; },
    clear: (handle: unknown): void => { queue.delete(handle as number); },
    fire: (upTo: number) => { const due = [...queue].filter(([, timer]) => timer.ms <= upTo); for (const [handle] of due) queue.delete(handle); for (const [, timer] of due) timer.fn(); },
  };
}

interface Pc {
  h: ReturnType<typeof harness>; address: string; id: string; mesh: DeviceMesh; core?: DeviceSync; numbers: FakeNumbers; timers: ReturnType<typeof handTimers>;
  /** Nobody can dial it directly. */
  down: boolean;
  /** How often its windows were told that the other one is offline. */
  offlines: number;
}

/** The two PCs and every wire between them. */
class Lan {
  readonly pcs: Pc[] = [];
  readonly wires: Array<{ from: Pc; way: Way; wire: Wire }> = [];
  open(from: Pc, to: Pc, way: Way): SocketLike {
    const made = wire();
    this.wires.push({ from, way, wire: made });
    void to.mesh.accept(made.ends[1], undefined, way).catch(() => undefined);
    return made.ends[0];
  }
  /** Every link over this way dies without a word. */
  kill(way: Way): void { for (const entry of this.wires) if (entry.way === way) entry.wire.dead = true; }
  /** `pc`'s keepalive cuts its ends of the dead ones. */
  hears(pc: Pc): void { for (const entry of this.wires) if (entry.wire.dead) entry.wire.hear(entry.from === pc ? 0 : 1); }
  /** What `pc` sent into dead wires. */
  lost(pc: Pc): number { return this.wires.reduce((sum, entry) => sum + entry.wire.lost[entry.from === pc ? 0 : 1], 0); }
}

const stops: Array<() => void> = [];
after(() => { for (const stop of stops) stop(); });

async function makePc(lan: Lan, name: string, n: number): Promise<Pc> {
  const h = harness();
  const address = `http://10.0.0.${n}:47811`;
  const identity = await DeviceIdentity.load({ db: h.db, host: fakeHost(), clock: h.clock, name });
  const timers = handTimers();
  const mesh = new DeviceMesh({
    db: h.db, identity, clock: h.clock, log: silentLog, bus: h.bus, timers, random: () => 0.5,
    dial: async (target) => {
      const other = lan.pcs.find((entry) => entry.address === target);
      if (!other || other.down) throw new Error('unreachable');
      return lan.open(pc, other, 'direct');
    },
  });
  mesh.updateSelf({ addresses: [address] });
  const numbers = new FakeNumbers(h.bus, { user: 1, device: n });
  numbers.know({ list: 'users', entry: OWNER });
  h.org.add(agent('ag_mara', 'Mara', {}));
  Object.assign(h.services, { numbers, devices: mesh });
  const pc: Pc = { h, address, id: identity.deviceId, mesh, numbers, timers, down: false, offlines: 0 };
  const phases: string[] = [];
  const sync = startSync({ s: h.services, mesh, lap: name => phases.push(name) });
  assert.deepEqual(phases, ['prepare', 'tables', 'deletions', 'listeners', 'firstLook', 'wakes', 'lists', 'links']);
  pc.core = sync.core;
  h.scheduler.start();
  stops.push(() => { sync.stop(); mesh.close(); });
  lan.pcs.push(pc);
  return pc;
}

const viaOf = (pc: Pc, other: Pc) => (pc.mesh.online(other.id) ? pc.mesh.list().find((device) => device.id === other.id)?.via ?? 'direct' : 'offline');

/** Two PCs of the owner, linked over `first` and level, with a tunnel as their other way. */
async function pair(first: Way) {
  const lan = new Lan();
  const a = await makePc(lan, 'Laptop', 1), b = await makePc(lan, 'Tower', 2);
  for (const [pc, other] of [[a, b], [b, a]] as const) {
    for (const [n, one, name] of [[1, a, 'Laptop'], [2, b, 'Tower']] as const) pc.numbers.know({ list: 'devices', entry: { n, user: 1, kind: 'pc', name, key: one.mesh.selfInfo().pub, commOnly: false, addedAt: 1 } as DeviceEntry });
    pc.mesh.setMeeting({ tunnel: async () => lan.open(pc, other, 'tunnel') });
  }
  a.down = b.down = first === 'tunnel';
  a.mesh.add(b.mesh.selfInfo(), { side: 'inviter' });
  b.mesh.add(a.mesh.selfInfo(), { side: 'joiner' });
  const both = (way: Way) => viaOf(a, b) === way && viaOf(b, a) === way;
  await until(() => both(first), `the first link (${first})`);
  for (const pc of [a, b]) pc.h.clock.advance(60_000);
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  const say = (pc: Pc, body: string): string => pc.h.chats.send({ conversationId: chat.id, authorId: 'human', authorKind: 'human', body } as never).id;
  const has = (pc: Pc, id: string): boolean => pc.h.chats.message(id) !== undefined;
  /** Written while the link is dead and `pc` does not know it: its notice is lost. */
  const intoTheDead = async (pc: Pc, body: string): Promise<string> => {
    const before = lan.lost(pc), id = say(pc, body);
    await until(() => lan.lost(pc) > before, 'the lost notice');
    return id;
  };
  const one = say(a, 'one');
  await until(() => has(b, one), 'the first line on the other PC');
  const two = say(b, 'two');
  await until(() => has(a, two), 'the answer back');
  await sleep(700); // what the two still tell each other about it (notices.ts POKE_MS)
  for (const [pc, other] of [[a, b], [b, a]] as const) {
    pc.h.bus.on('device.upserted', (device: Device) => { if (device.id === other.id && device.status === 'offline') pc.offlines++; });
  }
  return { lan, a, b, both, say, has, intoTheDead };
}

test('16.1.4: the other PC came back over the tunnel while this one still trusted the dead direct link: what was written meanwhile arrives', async () => {
  const { lan, a, b, both, has, intoTheDead } = await pair('direct');
  a.down = b.down = true; // b changed its network: only the tunnel is left
  lan.kill('direct');
  lan.hears(b);
  b.timers.fire(10_000);
  await until(() => viaOf(b, a) === 'tunnel', 'b on the tunnel');
  assert.equal(viaOf(a, b), 'direct', 'a holds the tunnel and still trusts the dead link');
  await sleep(700); // b's own catch-up over the tunnel is over
  const line = await intoTheDead(a, 'written into the dead link');
  assert.equal(has(b, line), false);
  lan.hears(a);
  await until(() => both('tunnel'), 'a on the tunnel');
  await until(() => has(b, line), 'the line on b');
  assert.equal(a.offlines, 0, 'and a never showed b as offline');
});

test('16.1.4: the direct link dies while the tunnel is still held beside it: what both wrote meanwhile arrives', async () => {
  const { lan, a, b, both, has, intoTheDead } = await pair('tunnel');
  a.down = b.down = false;
  for (let i = 0; i < 5 && !both('direct'); i++) { b.timers.fire(5_000); await sleep(200); }
  assert.ok(both('direct'), 'moved');
  await sleep(700);
  a.down = b.down = true;
  lan.kill('direct');
  const fromA = await intoTheDead(a, 'from a into the dead link'), fromB = await intoTheDead(b, 'from b into the dead link');
  assert.deepEqual([has(b, fromA), has(a, fromB)], [false, false]);
  lan.hears(a); lan.hears(b);
  await until(() => both('tunnel'), 'both on the tunnel');
  await until(() => has(b, fromA) && has(a, fromB), 'both lines');
  assert.deepEqual([a.offlines, b.offlines], [0, 0]);
});

test('16.1.4: the tunnel dies without a word and a direct link takes over: what both wrote meanwhile arrives, and no question that hangs in the tunnel holds it back', async () => {
  const { lan, a, b, both, say, has, intoTheDead } = await pair('tunnel');
  lan.kill('tunnel');
  const fromA = await intoTheDead(a, 'from a into the dead tunnel'), fromB = await intoTheDead(b, 'from b into the dead tunnel');
  assert.deepEqual([has(b, fromA), has(a, fromB)], [false, false]);
  for (const [pc, other] of [[a, b], [b, a]] as const) { const before = lan.lost(pc); void pc.core!.pull(other.id); await until(() => lan.lost(pc) > before, 'the lost question'); }
  a.down = b.down = false;
  for (let i = 0; i < 10 && !both('direct'); i++) { b.timers.fire(5_000); await sleep(200); }
  assert.ok(both('direct'), 'moved');
  await until(() => has(b, fromA) && has(a, fromB), 'both lines');
  lan.hears(a); lan.hears(b); // a minute later the keepalive cuts the dead tunnel: the questions left in it end and change nothing
  await sleep(100);
  const next = say(a, 'next from a'), back = say(b, 'next from b');
  await until(() => has(b, next) && has(a, back), 'what is written afterwards');
  assert.deepEqual([a.offlines, b.offlines], [0, 0]);
});
