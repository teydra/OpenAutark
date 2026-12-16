// 16.12.2026 both PCs redial (devices/mesh-retry.ts): after an ordinary close the larger id retries too, one backoff step
// behind the smaller id. Before, only the smaller id did – a link that only the larger id saw close, or that only the
// larger id could dial, stayed down until a restart. Simultaneous dials still end in exactly one link. The rig is
// mesh-nodes.ts (in-process sockets, manual clock and timers).
// Owns: these assertions only. Never: real sockets or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { silentLog } from './fakes.ts';
import { idOf, linkedBoth, linkedPair, settle, type Node } from './mesh-nodes.ts';

/** A link both PCs hold, dialed by the smaller id, older than the race window (it ran a while). */
async function oldLink(log?: Logger) {
  const pair = await linkedPair({ connectOnPair: false, ...(log ? { log } : {}) });
  await pair.low.mesh.connect(idOf(pair.high));
  await settle();
  assert.ok(linkedBoth(pair.low, pair.high));
  for (const node of [pair.low, pair.high]) node.clock.advance(60_000);
  return pair;
}

/** One call each way over the link each side holds: both hold the same, open link. */
async function pingBoth(low: Node, high: Node): Promise<void> {
  await low.mesh.call(idOf(high), 'ping', {});
  await high.mesh.call(idOf(low), 'ping', {});
}

test('asymmetric: a close only the larger id saw – the smaller id still holds the dead link – is redialed by the larger id', async () => {
  const { low, high } = await oldLink();
  low.cut!(); // the larger id's end closes; the smaller id never hears (sleep, a NAT that dropped the mapping)
  await settle();
  assert.equal(high.mesh.online(idOf(low)), false);
  assert.ok(low.mesh.online(idOf(high)), 'the smaller id still holds the dead link and has nothing to retry');
  assert.equal(low.timers.count(), 0);
  assert.equal(high.timers.count(), 1, 'the larger id redials too');
  assert.equal(high.timers.delays.at(-1), 2_000, 'one step behind the smaller id\'s first (1 s)');
  high.timers.fire();
  await settle();
  assert.ok(linkedBoth(low, high), 'the link is back without a restart');
  assert.deepEqual(low.accepted, [idOf(high)], 'the new dial replaced the dead link');
  await pingBoth(low, high);
  assert.equal(low.timers.count() + high.timers.count(), 0, 'nothing left scheduled');
});

test('asymmetric: after a close both saw, only the larger id can reach the other – it links, the smaller id\'s retries end', async () => {
  const { low, high } = await oldLink();
  high.down = true; // the smaller id's dials to the larger fail (its address changed, a firewall one way)
  low.silence!(); // the link closes on both ends
  await settle();
  assert.deepEqual([low.timers.count(), high.timers.count()], [1, 1], 'both retry');
  assert.deepEqual([low.timers.delays.at(-1), high.timers.delays.at(-1)], [1_000, 2_000]);
  for (let round = 0; round < 3; round++) { low.timers.fire(); await settle(); } // 1, 2, 4 s: each dial fails
  assert.equal(linkedBoth(low, high), false);
  assert.equal(low.timers.count(), 1, 'the smaller id keeps its backoff');
  high.timers.fire(); // the larger id's step
  await settle();
  assert.ok(linkedBoth(low, high));
  await pingBoth(low, high);
  assert.equal(low.timers.count() + high.timers.count(), 0, 'the link ended both pending retries');
});

test('simultaneous: both retries fire at the same moment – exactly one link stays, the same on both sides, and nothing swaps after', async () => {
  const lines: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const log: Logger = { ...silentLog, info: (message: string, data?: Record<string, unknown>) => { lines.push({ message, data }); } };
  const { low, high } = await oldLink(log);
  low.silence!(); // the link closes on both ends
  await settle();
  assert.deepEqual([low.timers.count(), high.timers.count()], [1, 1], 'both retry');
  low.accepted.length = 0; high.accepted.length = 0;
  for (const node of [low, high]) node.timers.fire(); // both dial at once
  await settle();
  assert.ok(linkedBoth(low, high));
  assert.deepEqual(high.accepted, [idOf(low)], 'the larger id took the smaller id\'s dial: that is the one link');
  assert.notDeepEqual(low.accepted, [], 'the larger id did dial');
  await pingBoth(low, high);
  assert.equal(low.timers.count() + high.timers.count(), 0, 'no retry pends: no link closed after the race was decided');
  const before = lines.length;
  await settle();
  await pingBoth(low, high);
  assert.ok(linkedBoth(low, high));
  assert.deepEqual(lines.slice(before).filter((line) => line.message === 'peer link closed' || line.message === 'peer dialed'), [], 'no further dial, no swap');
});

// 16.12.2026 a PC coming online at the meeting server (rendezvous/service.ts presence → mesh.cameOnline): before, only the
// smaller id dialed and the larger one waited – a smaller id that could not reach the other left the pair apart.
test('came online: the smaller id dials now, the larger id one step behind – the first link ends the other timer', async () => {
  const { low, high } = await linkedPair({ connectOnPair: false });
  high.mesh.cameOnline(idOf(low), true);
  assert.equal(high.timers.count(), 1, 'the larger id dials too');
  assert.equal(high.timers.delays.at(-1), 2_000, 'one step behind');
  low.mesh.cameOnline(idOf(high), true);
  await settle();
  assert.ok(linkedBoth(low, high));
  assert.equal(low.timers.count() + high.timers.count(), 0, 'the link ended the larger id\'s timer');
  await pingBoth(low, high);
});

test('came online: when the smaller id cannot reach the other, the larger id\'s dial links them', async () => {
  const { low, high } = await linkedPair({ connectOnPair: false });
  high.down = true; // dials to the larger id fail
  low.mesh.cameOnline(idOf(high), true);
  high.mesh.cameOnline(idOf(low), true);
  await settle();
  assert.equal(low.mesh.online(idOf(high)), false);
  high.timers.fire();
  await settle();
  assert.ok(linkedBoth(low, high), 'linked without a restart');
  assert.equal(low.timers.count() + high.timers.count(), 0, 'nothing left scheduled');
  await pingBoth(low, high);
});

test('came online: while the two never linked, the larger id dials at once (P5)', async () => {
  const { low, high } = await linkedPair({ connectOnPair: false });
  high.mesh.cameOnline(idOf(low), false);
  await settle();
  assert.ok(linkedBoth(low, high));
  assert.equal(high.timers.count(), 0);
});
