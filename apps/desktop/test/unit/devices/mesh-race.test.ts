// B-084 the link-up race (devices/mesh.ts + mesh-retry.ts): a PC dials one that has not stored it yet (the devices list
// has not arrived there): a 4003 within 10 s of this PC's row gets exactly one more dial after RACE_RETRY_MS; a later
// refusal still ends the retries; both sides retry after a close (16.12.2026: in a row's first minute and later alike).
// In-process socket pairs, manual clock and timers: nothing runs that a test does not fire.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { DeviceMesh, type Timers } from '../../../src/runtime/devices/mesh.ts';
import { EARLY_REFUSAL_MS, MeshRetries, RACE_RETRY_MS } from '../../../src/runtime/devices/mesh-retry.ts';

/** A row this old was linked a while ago (no link-up race any more). */
const OLD_MS = 60_000;
import { socketPair } from './socket-pair.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { ManualClock, fakeHost, memoryDb, recordingBus, silentLog } from './fakes.ts';

type HandTimers = Timers & { fire(): void; count(): number; delays: number[] };
interface Pc { id: string; fingerprint: string; address: string; mesh: DeviceMesh; db: ReturnType<typeof memoryDb>; clock: ManualClock; timers: HandTimers }

const pcs = new Map<string, Pc>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Handshakes under way: a link's handshake is asynchronous WebCrypto (the link core, identity-sync P3). */
let handshakes = 0;
/** Lets what the last step started run out: 20 ms, every handshake to its end (≤ 5 s), 20 ms for what follows it. */
const settle = async () => { await sleep(20); for (let i = 0; i < 1_000 && handshakes > 0; i++) await sleep(5); await sleep(20); };

function handTimers(): HandTimers {
  const queue = new Map<number, () => void>();
  let next = 0;
  const delays: number[] = [];
  return {
    delays,
    set: (fn, ms) => { delays.push(ms); queue.set(++next, fn); return next; },
    clear: (handle) => { queue.delete(handle as number); },
    fire: () => { const fns = [...queue.values()]; queue.clear(); fns.forEach((fn) => fn()); },
    count: () => queue.size,
  };
}

async function pc(name: string, address: string): Promise<Pc> {
  const db = memoryDb();
  const clock = new ManualClock();
  const timers = handTimers();
  const identity = await DeviceIdentity.load({ db, host: fakeHost(), clock, name });
  const mesh = new DeviceMesh({
    db, identity, clock, log: silentLog, bus: recordingBus().bus, timers, random: () => 0.5,
    dial: async (target) => {
      const [mine, theirs] = socketPair();
      handshakes++;
      void pcs.get(target)!.mesh.accept(theirs).catch(() => {}).finally(() => { handshakes--; });
      return mine;
    },
  });
  mesh.updateSelf({ addresses: [address] });
  const node = { id: identity.deviceId, fingerprint: identity.fingerprint, address, mesh, db, clock, timers };
  pcs.set(address, node);
  return node;
}

/** Two PCs that know nothing of each other yet; `low`/`high` by device id. */
async function two() {
  pcs.clear();
  const x = await pc('Laptop', 'http://10.0.0.1:47811');
  const y = await pc('Tower', 'http://10.0.0.2:47811');
  return x.id < y.id ? { low: x, high: y } : { low: y, high: x };
}

/** `node` stores `other` the way the devices list does when it arrives, without dialing (that PC "takes it later"). */
const store = (node: Pc, other: Pc, pairedAt: number) => new DevicesRepo(node.db).upsert({
  id: other.id, name: 'Other', kind: 'pc', role: 'home', fingerprint: other.fingerprint, publicKey: other.mesh.selfInfo().pub,
  addresses: [other.address], caps: {}, status: 'offline', self: false, pairedAt, lastSeenAt: pairedAt,
});
const linked = (x: Pc, y: Pc) => x.mesh.online(y.id) && y.mesh.online(x.id);

for (const side of ['low', 'high'] as const) {
  test(`a refusal right after linking (${side} id dials first) gets one more dial, which links once the other PC stored this one`, async () => {
    const pair = await two();
    const [dialer, other] = side === 'low' ? [pair.low, pair.high] : [pair.high, pair.low];
    dialer.mesh.add(other.mesh.selfInfo(), { side: 'joiner' }); // the other PC has not taken the devices list yet
    await settle();
    assert.equal(linked(dialer, other), false);
    assert.equal(dialer.timers.count(), 1, 'one retry, not the end');
    assert.equal(dialer.timers.delays.at(-1), RACE_RETRY_MS);
    store(other, dialer, other.clock.now()); // the devices list arrives there
    dialer.clock.advance(RACE_RETRY_MS);
    dialer.timers.fire();
    await settle();
    assert.ok(linked(dialer, other));
    assert.equal(dialer.timers.count() + other.timers.count(), 0, 'nothing left scheduled');
  });
}

test('exactly one race retry: a second refusal ends it; close() clears a pending one', async () => {
  const { low, high } = await two();
  high.mesh.add(low.mesh.selfInfo(), { side: 'joiner' });
  await settle();
  assert.equal(high.timers.count(), 1);
  high.timers.fire(); // the other PC still does not know this one
  await settle();
  assert.equal(high.timers.count(), 0, 'no second race retry: no polling');
  assert.equal(linked(low, high), false);

  const again = await two();
  again.low.mesh.add(again.high.mesh.selfInfo(), { side: 'joiner' });
  await settle();
  assert.equal(again.low.timers.count(), 1);
  again.low.mesh.close();
  assert.equal(again.low.timers.count(), 0, 'stop clears the race timer');

  // RG: a dial still in flight when the mesh closes – its refusal arrives after close() and arms nothing
  const late = await two();
  store(late.low, late.high, late.low.clock.now());
  const dial = late.low.mesh.connect(late.high.id);
  late.low.mesh.close();
  await dial.catch(() => undefined);
  await settle();
  assert.equal(late.low.timers.count(), 0, 'no timer survives close()');
});

test('one retry slot per PC: a race retry and a backoff step never pend together, the first armed stands', () => {
  const timers = handTimers();
  const runs: string[] = [];
  const retries = new MeshRetries(timers, (id) => runs.push(id), () => 0.5); // 0.5: the jitter's middle, exact steps
  const smaller = { smaller: true, pairedAt: 1_000, now: 1_500 }; // linked half a second ago
  assert.equal(retries.after('pc', 'refused', smaller), `in ${RACE_RETRY_MS / 1000} s`, 'an early refusal: the race retry');
  assert.equal(retries.after('pc', 'failed', smaller), 'pending (refused)', 'a failed dial (e.g. a call\'s) meanwhile');
  assert.equal(retries.after('pc', 'closed', smaller), 'pending (refused)');
  assert.equal(timers.count(), 1, 'one timer for the PC, not one per cause');
  assert.deepEqual(timers.delays, [RACE_RETRY_MS]);
  timers.fire();
  assert.deepEqual(runs, ['pc']);
  assert.equal(retries.after('pc', 'failed', smaller), 'in 1 s', 'that dial failed: the backoff starts at its first step');
  timers.fire();
  assert.equal(retries.after('pc', 'failed', smaller), 'in 2 s', 'and doubles');
  assert.match(retries.after('pc', 'refused', smaller), /^none: refused/, 'one race retry per pairing: the second refusal ends it');
  assert.equal(timers.count(), 0, 'a refusal cancels the pending step');
  assert.equal(retries.after('pc', 'refused', { ...smaller, pairedAt: 1_200 }), `in ${RACE_RETRY_MS / 1000} s`, 'a new pairing has its own');
  assert.equal(retries.after('other', 'failed', smaller), 'in 1 s');
  assert.equal(timers.count(), 2, 'each PC has its own slot');
  retries.cancel('pc');
  assert.equal(timers.count(), 1);
  retries.clear();
  assert.equal(retries.after('pc', 'failed', smaller), 'none: the mesh closed');
  assert.equal(timers.count(), 0, 'after clear() nothing is armed');
});

test('the rule (16.12.2026): both sides retry a close or a failed dial, the larger id one step behind; a late refusal ends it', () => {
  const timers = handTimers();
  const retries = new MeshRetries(timers, () => undefined, () => 0.5);
  const now = 10 * OLD_MS;
  const larger = { smaller: false, pairedAt: 0, now };
  const smaller = { ...larger, smaller: true };
  assert.equal(retries.after('a', 'closed', smaller), 'in 1 s', 'the smaller id first');
  assert.equal(retries.after('b', 'closed', larger), 'in 2 s', 'the larger id too, one step behind');
  assert.equal(retries.after('c', 'failed', larger), 'in 2 s', 'a failed dial as well');
  assert.equal(retries.after('d', 'linked', larger), 'in 2 s', 'the inviter waits a step for the joiner\'s dial');
  assert.equal(retries.after('fresh', 'closed', { ...larger, pairedAt: now - 1 }), 'in 2 s', 'a fresh row the same');
  assert.equal(retries.after('late', 'refused', smaller), 'none: refused, the other PC does not accept this one');
  assert.equal(timers.count(), 5);
  timers.fire(); // every step ran and failed: the larger id's backoff doubles up to 30 s like the smaller one's
  const steps = [retries.after('a', 'failed', smaller), retries.after('b', 'failed', larger)];
  assert.deepEqual(steps, ['in 2 s', 'in 4 s']);
  for (let i = 0; i < 6; i++) { timers.fire(); retries.after('a', 'failed', smaller); retries.after('b', 'failed', larger); }
  assert.deepEqual(timers.delays.slice(-2), [30_000, 30_000], 'both end at PACE.link max');
});

test('after a drop the retries spread ±20 % (17.12.2026): PCs do not all dial again on the same second', () => {
  const timers = handTimers();
  const facts = { smaller: true, pairedAt: 0, now: 10 * OLD_MS };
  new MeshRetries(timers, () => undefined, () => 0).after('a', 'closed', facts);
  new MeshRetries(timers, () => undefined, () => 1).after('a', 'closed', facts);
  new MeshRetries(timers, () => undefined).after('a', 'closed', facts);
  const [low, high, real] = timers.delays;
  assert.deepEqual([low, high], [800, 1_200], 'the first step 1 s, spread 0.8–1.2 s');
  assert.ok(real >= 800 && real <= 1_200, `Math.random stays in the band: ${real}`);
});

test('a refusal later than EARLY_REFUSAL_MS after linking ends the retries as before', async () => {
  const { low, high } = await two();
  store(low, high, low.clock.now() - EARLY_REFUSAL_MS); // linked 10 s ago; the other PC unlinked this one
  await low.mesh.connect(high.id).catch(() => undefined);
  await settle();
  assert.equal(low.timers.count(), 0);
});

test('both sides retry after a close: in a row\'s first minute and in an older row alike (16.12.2026)', async () => {
  const { low, high } = await two();
  low.mesh.add(high.mesh.selfInfo(), { side: 'inviter' });
  high.mesh.add(low.mesh.selfInfo(), { side: 'joiner' });
  await settle();
  assert.ok(linked(low, high));
  (await low.mesh.connect(high.id)).channel.close();
  await settle();
  assert.equal(low.timers.count(), 1);
  assert.equal(high.timers.count(), 1, 'the higher id retries too while the row is fresh');
  high.timers.fire();
  await settle();
  assert.ok(linked(low, high));
  assert.equal(low.timers.count() + high.timers.count(), 0, 'the new link ended both pending retries');

  for (const node of [low, high]) node.clock.advance(OLD_MS);
  (await low.mesh.connect(high.id)).channel.close();
  await settle();
  assert.equal(low.timers.count(), 1);
  assert.equal(high.timers.count(), 1, 'an older row: the higher id retries too (before 16.12.2026 it waited for good)');
});

test('16.12.2026: every failed dial re-arms the backoff – an error that is not "unavailable" no longer ends the retries silently', async () => {
  const { low, high } = await two();
  store(low, high, low.clock.now() - OLD_MS); // an old row
  low.mesh.setMeeting({ addresses: () => { throw new Error('meeting state broke'); }, tunnel: () => undefined });
  await assert.rejects(low.mesh.connect(high.id));
  await settle();
  assert.equal(low.timers.count(), 1, 'the chain goes on');
  assert.equal(low.mesh.list().find((device) => device.id === high.id)?.status, 'offline');
});

test('16.12.2026: a dial that fails while the other PC\'s own dial linked meanwhile arms nothing and does not mark it offline', async () => {
  const { low, high } = await two();
  store(low, high, low.clock.now() - OLD_MS);
  store(high, low, high.clock.now() - OLD_MS);
  new DevicesRepo(low.db).patch(high.id, { addresses: [] }); // low's dial goes only by the meeting server…
  low.mesh.setMeeting({
    addresses: () => [],
    rtc: async () => { await high.mesh.connect(low.id); await settle(); throw new Error('no data channel'); }, // …while high dials low
    tunnel: () => undefined,
  });
  await assert.rejects(low.mesh.connect(high.id));
  await settle();
  assert.ok(linked(low, high), 'high\'s link stays');
  assert.equal(low.timers.count(), 0, 'no retry pends beside a live link (it would also carry a stale backoff step)');
  assert.equal(low.mesh.list().find((device) => device.id === high.id)?.status, 'online');
});
