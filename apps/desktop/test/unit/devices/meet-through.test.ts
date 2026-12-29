// Two PCs whose networks block each other link through a PC that passes on (rendezvous/pair-way.ts `through`), over the relays and the
// Air of ways-rig.ts: whoever of the two can ask for a passage, one room carries the link, and it ends with it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { MINUTE, Net, SECOND } from '../link/find-net.ts';
import { idOf, linkedBoth, linkedPair, type Node } from './mesh-nodes.ts';
import { Air, onRelays } from './ways-rig.ts';

async function strict(who: { low?: boolean; high?: boolean }, blocked = true) {
  const { low, high } = await linkedPair({ connectOnPair: false });
  low.down = high.down = true;
  const net = new Net(), air = new Air();
  air.blocked = blocked;
  onRelays(net, air, low, who.low ? { through: air.passage } : {});
  onRelays(net, air, high, who.high ? { through: air.passage } : {});
  return { net, air, low, high, both: () => linkedBoth(low, high) };
}
const wayOf = (at: Node, other: Node) => at.mesh.list().find(({ id }) => id === idOf(other))?.via;
const open = (air: Air) => air.passages.filter((one) => !one.ended).length;

for (const who of [{ low: true }, { high: true }, { low: true, high: true }]) {
  test(`the direct way is blocked, ${Object.keys(who).join(' and ')} can ask a PC: they link through it, and the room ends with the link`, async () => {
    const { net, air, low, high, both } = await strict(who);
    await net.time.advance(25 * SECOND);
    assert.ok(both());
    assert.deepEqual([wayOf(low, high), wayOf(high, low), open(air)], ['pc', 'pc', 1]);
    await net.time.advance(5 * MINUTE);
    assert.deepEqual([air.opened.length, open(air)], [1, 1]);
    air.opened[0]!.cut();
    await net.time.advance(SECOND / 10);
    assert.equal(open(air), 0);
    await net.time.advance(MINUTE);
    assert.ok(both());
    net.stop();
  });
}

test('a direct way is there: no PC is asked', async () => {
  const { net, air, low, high, both } = await strict({ low: true, high: true }, false);
  await net.time.advance(MINUTE);
  assert.ok(both());
  assert.deepEqual([wayOf(low, high), air.passages.length], ['rtc', 0]);
  net.stop();
});

test('the PC lets nobody through: they do not link, and no room stays open once the other one is removed', async () => {
  const { net, air, low, both } = await strict({ low: true });
  Object.assign(air, { meet: () => false });
  await net.time.advance(3 * MINUTE);
  assert.equal(both(), false);
  assert.ok(air.passages.length >= 1 && open(air) <= 1);
  low.mesh.revoke(low.mesh.list().find((one) => !one.self)!.id);
  await net.time.advance(MINUTE);
  assert.equal(open(air), 0);
  net.stop();
});
