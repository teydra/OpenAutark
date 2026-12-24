// 5.1.15 (24.12.2026): one phone stands twice in the company, and its two entries are in use on two PCs of one person that do
// not know it of each other. Each PC used to end the entry the other one kept, and the phone had none left. PCs with their
// real change lists, marks and removals (pcs.ts).
// Owns: these assertions. Never: how one PC alone tells which entry goes (one-entry.test.ts, devices/twins.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARKS_METHOD } from '../../../src/runtime/devices/marks.ts';
import { EVERY_LINK } from '../../../src/runtime/devices/mesh.ts';
import { cameLater, SETTLE_MS, staysBeside, type TwinRow } from '../../../src/runtime/devices/twins.ts';
import { markOf } from '../../../src/shared/company/index.ts';
import { apart, join, level, link, makePc, pair, phonesOf, row, together, unlink, type Pc } from './pcs.ts';
import { World } from './rig.ts';

const MINUTE = 60_000;
const later = (ms: number, ...pcs: Pc[]) => { for (const pc of pcs) pc.clock.advance(ms); };
const listed = (...pcs: Pc[]) => pcs.map((pc) => phonesOf(pc));

/** Two PCs of one person, level with each other, that both list one phone twice; nothing linked from either entry yet. */
async function twice() {
  const world = new World({ realNumbers: true });
  const desk = await makePc(world, 'Desk', 'http://10.0.0.1:47812', { setUp: true });
  const laptop = await makePc(world, 'Laptop', 'http://10.0.0.3:47812');
  await join(laptop, desk);
  const mark = await markOf('android', 'one');
  const first = await pair(desk, { about: { mark } });
  await level(desk, laptop);
  later(MINUTE, desk, laptop);
  const second = await pair(laptop, { about: { mark } });
  await level(desk, laptop);
  assert.deepEqual(listed(desk, laptop), [[first, second], [first, second]], 'both PCs list both');
  later(SETTLE_MS + MINUTE, desk, laptop);
  return { world, desk, laptop, mark, first, second };
}

test('both entries of one phone link at the same moment, each with another PC: one is left, on both', async () => {
  const { desk, laptop, mark, first, second } = await twice();
  await Promise.all([link(desk, first, mark), link(laptop, second, mark)]);
  await level(desk, laptop);
  assert.deepEqual(listed(desk, laptop), [[second], [second]]);
  assert.equal(row(desk, second)?.revokedAt, undefined, 'and it is no removed one');
});

test('the same while the two PCs do not reach each other: one is left once they do', async () => {
  const { desk, laptop, mark, first, second } = await twice();
  await apart(desk, laptop);
  await link(desk, first, mark);
  await link(laptop, second, mark);
  assert.deepEqual(phonesOf(desk), [first, second], 'the desk PC cannot ask, so it ends nothing');
  later(MINUTE, desk, laptop);
  await together(desk, laptop);
  assert.deepEqual(listed(desk, laptop), [[second], [second]]);
});

test('the later entry that nothing uses still goes – once the other PC can be asked, and says so', async () => {
  const { desk, laptop, mark, first, second } = await twice();
  await apart(desk, laptop);
  await link(desk, first, mark);
  assert.deepEqual(phonesOf(desk), [first, second], 'not without its word');
  await together(desk, laptop);
  assert.deepEqual(listed(desk, laptop), [[first], [first]]);
});

test('a PC that does not know the question gives no word: both entries stay', async () => {
  const { desk, laptop, mark, first, second } = await twice();
  let asked = 0;
  laptop.dev.mesh.register(MARKS_METHOD, async (params) => { if ((params as { ask?: unknown }).ask) asked += 1; return { ok: true }; }, EVERY_LINK);
  await link(desk, first, mark);
  await level(desk, laptop);
  assert.equal(asked, 1, 'it was asked, once');
  assert.deepEqual(listed(desk, laptop), [[first, second], [first, second]]);
  await link(desk, first, mark);
  assert.equal(asked, 1, 'and not at every link');
});

test('a phone that stands twice: the other PCs hear at once that a link began, and keep that entry', async () => {
  const { world, desk, laptop, mark, first, second } = await twice();
  const old = await makePc(world, 'Old laptop', 'http://10.0.0.4:47812');
  await join(old, desk);
  await level(desk, laptop, old);
  await apart(desk, old); // it may end an entry too and cannot be asked: so both stay for now
  await link(desk, first, mark);
  await level(desk, laptop);
  const key = row(desk, first)!.publicKey!;
  assert.equal(laptop.entries!.marks.of(key).linkedAt, desk.entries!.marks.of(key).linkedAt, 'the laptop knows of the link');

  later(MINUTE, desk, laptop, old);
  await unlink(desk, first);
  await link(laptop, second, mark);
  await level(desk, laptop);
  assert.deepEqual(listed(desk, laptop), [[first, second], [first, second]], 'both are in use: neither ends');
});

test('which entry came later is the same everywhere, and a PC gives its word only for an entry it will keep', () => {
  const one: TwinRow = { key: 'a', user: 1, kind: 'phone', addedAt: 1000, saidAt: 1000, knownAt: 1000, mark: 'm' };
  const two: TwinRow = { ...one, key: 'b' };
  assert.deepEqual([cameLater(two, one), cameLater(one, two)], [true, false], 'made in the same moment: the keys decide');
  assert.equal(cameLater({ ...one, addedAt: 1001 }, two), true);

  const now = 1000 + 5 * SETTLE_MS;
  assert.equal(staysBeside(one, two, now), false, 'never used here: it would go as soon as the other one links');
  assert.equal(staysBeside({ ...one, linkedAt: 1000 + SETTLE_MS }, two, now), false, 'used only while the other one was new');
  assert.equal(staysBeside({ ...one, linkedAt: 1000 + SETTLE_MS, online: true }, two, now), false, 'a link that is open now ends some day');
  assert.equal(staysBeside({ ...one, linkedAt: 1001 + SETTLE_MS }, two, now), true);
  assert.equal(staysBeside({ ...one, self: true }, two, now), true, 'a PC keeps itself');
});
