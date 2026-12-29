// Two ways to the same PC at once (rendezvous/meet.ts over the relays, and the server or an address beside it): which link
// stays (mesh-direct.ts meet), and that both ends keep the same one, in whatever order the two arrive. In-process socket
// pairs; a way can hold back what its dialer sends from the proof on, so that the other end takes its links in another order.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SocketLike } from '../../../src/runtime/devices/channel.ts';
import { GRACE_MS } from '../../../src/runtime/devices/mesh-direct.ts';
import { socketPair } from './socket-pair.ts';
import { idOf, linkedBoth, linkedPair, settle, until, type Node } from './mesh-nodes.ts';

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** A way from a PC to `other`. `open`: neither end closed it yet. `late`: what the dialer sends after its hello, its close too, waits for this. */
function wayTo(other: Node, late?: Promise<void>) {
  const [mine, theirs] = socketPair();
  let sent = 0, before: Promise<void> = Promise.resolve();
  const way = { open: true, socket: mine };
  const inTurn = (step: () => void) => { if (!late) { step(); return; } before = before.then(() => late).then(step); };
  way.socket = {
    ...mine,
    send: (data) => { if (sent++ === 0) mine.send(data); else inTurn(() => { mine.send(data); }); },
    close: (code) => { way.open = false; if (late) before = before.then(() => late).then(() => sleep(10)); inTurn(() => { mine.close(code); }); }, // later than the proof: that end holds both for a moment
  };
  theirs.onClose(() => { way.open = false; });
  void other.mesh.accept(theirs, undefined, 'rtc').catch(() => undefined);
  return way;
}
const over = (from: Node, to: Node, way: { socket: SocketLike }) => from.mesh.linkOver(idOf(to), async () => way.socket);
const gate = () => { let open!: () => void; const shut = new Promise<void>((resolve) => { open = resolve; }); return { shut, open }; };

/** Both ends have a link, and what one asks the other answers, both ways. */
async function works(x: Node, y: Node): Promise<void> {
  await until(() => linkedBoth(x, y), 'a link at both ends');
  assert.equal((await x.mesh.call(idOf(y), 'ping', null, undefined, 2_000) as { ok: boolean }).ok, true);
  assert.equal((await y.mesh.call(idOf(x), 'ping', null, undefined, 2_000) as { ok: boolean }).ok, true);
}

for (const side of ['low', 'high'] as const) {
  for (const order of ['same', 'other'] as const) {
    test(`two ways one PC (${side} id) opened, arriving in the ${order} order: both ends keep the one the smaller id took last`, async () => {
      const { low, high } = await linkedPair({ connectOnPair: false });
      const [from, to] = side === 'low' ? [low, high] : [high, low];
      const first = gate(), a = wayTo(to, first.shut), b = wayTo(to);
      if (order === 'same') first.open();
      await over(from, to, a);
      if (order === 'same') await until(() => linkedBoth(from, to), 'the first link');
      await over(from, to, b);
      await until(() => to.mesh.online(idOf(from)), 'the second link');
      first.open();
      await sleep(40);
      await settle();
      assert.deepEqual([a.open, b.open], side === 'high' && order === 'other' ? [true, false] : [false, true]);
      await works(from, to);
    });
  }
}

test('a link its dialer lost without a word goes once the time for a close is over', async () => {
  const { low, high } = await linkedPair({ connectOnPair: false });
  const never = gate(), a = wayTo(high);
  await over(low, high, a);
  await until(() => linkedBoth(low, high), 'the first link');
  const quiet = a.socket.close.bind(a.socket);
  a.socket.close = () => { void never.shut.then(() => quiet()); }; // its close never arrives
  const b = wayTo(high);
  await over(low, high, b);
  await settle();
  await works(low, high);
  high.timers.fire(GRACE_MS);
  await settle();
  assert.deepEqual([a.open, b.open], [false, true]);
  await works(low, high);
});

test('both PCs open two ways each at once: one link is left, the same at both ends', async () => {
  for (let round = 0; round < 24; round++) {
    const { a, b } = await linkedPair({ connectOnPair: false });
    // Different pauses each round, the same in every run.
    const pause = (n: number) => ((round * 7 + n * 13) % 12);
    const ways: Array<{ open: boolean }> = [];
    await Promise.allSettled([[a, b], [a, b], [b, a], [b, a]].map(async ([from, to], n) => {
      await sleep(pause(n));
      const way = wayTo(to!, sleep(pause(n + 4)));
      ways.push(way);
      await over(from!, to!, way);
    }));
    await sleep(40); // the last close
    await settle();
    await works(a, b);
    assert.equal(ways.filter((way) => way.open).length, 1, `round ${round}`);
  }
});

test('a try that opens after another link came up is closed, and that link stays', async () => {
  const { low, high } = await linkedPair({ connectOnPair: false });
  const slow = gate(), late = wayTo(high), quick = wayTo(low);
  const trying = low.mesh.linkOver(idOf(high), async () => { await slow.shut; return late.socket; });
  await over(high, low, quick);
  await until(() => linkedBoth(low, high), 'the quick link');
  slow.open();
  await trying;
  await settle();
  assert.deepEqual([late.open, quick.open], [false, true]);
  await works(low, high);
});

test('who waits for a slow dial gets the link that comes up meanwhile', async () => {
  const { low, high } = await linkedPair({ connectOnPair: false });
  const slow = gate();
  low.hold = slow.shut;
  const asked = low.mesh.call(idOf(high), 'ping', null);
  await over(high, low, wayTo(low));
  assert.equal((await asked as { ok: boolean }).ok, true);
  slow.open();
  await settle();
  await works(low, high);
});

test('only what a person or an agent does there says that the PC is needed', async () => {
  const { low, high } = await linkedPair({ connectOnPair: false });
  const needed: string[] = [];
  low.mesh.setRelays({ known: () => false, reach: async () => 'silent', needed: (device) => { needed.push(device.id); }, blocked: () => false });
  high.down = true;
  await assert.rejects(low.mesh.call(idOf(high), 'feed.changed', {}));
  assert.deepEqual(needed, []);
  await assert.rejects(low.mesh.call(idOf(high), 'tools.call', {}));
  assert.deepEqual(needed, [idOf(high)]);
});
