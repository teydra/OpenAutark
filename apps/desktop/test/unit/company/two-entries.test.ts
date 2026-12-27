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
import { phoneKeys } from './phone.ts';
import { settle, World } from './rig.ts';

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
  const keys = phoneKeys();
  const first = await pair(desk, { about: { mark }, keys });
  await level(desk, laptop);
  later(MINUTE, desk, laptop);
  const second = await pair(laptop, { about: { mark } });
  await level(desk, laptop);
  assert.deepEqual(listed(desk, laptop), [[first, second], [first, second]], 'both PCs list both');
  later(SETTLE_MS + MINUTE, desk, laptop);
  return { world, desk, laptop, mark, keys, first, second };
}

/** From now on this PC answers a question about two entries with what `reply` makes of its own answer; how often it was asked. */
function answering(pc: Pc, reply: (own: { ok: boolean; keeps?: boolean }) => unknown): { asked: number } {
  const marks = pc.entries!.marks as unknown as { hear(params: unknown, from: string): void; word(ask: unknown): { keeps?: boolean } };
  const count = { asked: 0 };
  pc.dev.mesh.register(MARKS_METHOD, async (params, from) => {
    const { ask } = params as { ask?: unknown };
    marks.hear(params, from);
    if (!ask) return { ok: true };
    count.asked += 1;
    return reply({ ok: true, ...marks.word(ask) });
  }, EVERY_LINK);
  return count;
}

/** This PC answers and does not act: else it hears of the link too, asks in its turn, and may end the entry before the PC the test looks at. */
function onlyAnswers(pc: Pc): void { (pc.entries!.marks as unknown as { merge(): void }).merge = () => undefined; }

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

test('both PCs dial at once, and the link their questions went over is replaced before an answer: they ask again, and one is left', async () => {
  const { world, desk, laptop, mark, first, second } = await twice();
  await apart(desk, laptop);
  await link(desk, first, mark);
  const low = desk.dev.identity.deviceId < laptop.dev.identity.deviceId ? desk : laptop;
  const letDial = world.hold(low.dev); // the link that stays is the one this PC dials: it comes second here
  let answer!: () => void;
  const answers = new Promise<void>((resolve) => { answer = resolve; });
  const counts = [desk, laptop].map((pc) => answering(pc, async (own) => { await answers; return own; }));
  for (const pc of [desk, laptop]) pc.dev.mesh.reconnect();
  for (let i = 0; i < 400 && counts.some((count) => !count.asked); i++) await settle(1);
  assert.deepEqual(counts, [{ asked: 1 }, { asked: 1 }], 'each asked the other over the first link');
  assert.deepEqual(listed(desk, laptop), [[first, second], [first, second]]);
  const replaced = new Promise<void>((resolve) => { const off = low.dev.bus.on('link.up', () => { off(); resolve(); }); });
  letDial();
  await replaced;
  answer(); // too late: the link it would go over is closed
  await level(desk, laptop);
  assert.deepEqual(listed(desk, laptop), [[first], [first]]);
});

for (const [what, answer] of [['does not know the question', { ok: true }], ['says no', { ok: true, keeps: false }]] as const) {
  test(`a PC that ${what}: both entries stay, and a minute later it is asked again`, async () => {
    const { desk, laptop, mark, first, second } = await twice();
    onlyAnswers(laptop);
    let agrees = false;
    const count = answering(laptop, (own) => (agrees ? own : answer));
    await link(desk, first, mark);
    await level(desk, laptop);
    assert.equal(count.asked, 1, 'it was asked, once');
    assert.deepEqual(listed(desk, laptop), [[first, second], [first, second]]);
    await link(desk, first, mark);
    assert.equal(count.asked, 1, 'and not at every link');
    agrees = true;
    later(MINUTE, desk, laptop);
    await link(desk, first, mark);
    await level(desk, laptop);
    assert.equal(count.asked, 2);
    assert.deepEqual(listed(desk, laptop), [[first], [first]]);
  });
}

test('a clock that was far ahead when it asked and is right again does not keep the question from being asked', async () => {
  const { desk, laptop, mark, first } = await twice();
  onlyAnswers(laptop);
  const count = answering(laptop, () => ({ ok: true }));
  later(24 * 60 * MINUTE, desk);
  await link(desk, first, mark);
  await level(desk, laptop);
  assert.equal(count.asked, 1);
  later(-24 * 60 * MINUTE + 2 * MINUTE, desk);
  await link(desk, first, mark);
  await level(desk, laptop);
  assert.equal(count.asked, 2);
});

test('the phone turns up on the later entry right after that PC gave its word: the first one stays, on both', async () => {
  const { desk, laptop, mark, first, second } = await twice();
  const count = answering(laptop, async (own) => {
    assert.equal(own.keeps, true, 'it will keep the first one');
    await link(laptop, second, mark);
    return own;
  });
  await link(desk, first, mark);
  await level(desk, laptop);
  assert.ok(count.asked > 0);
  assert.ok(phonesOf(laptop).includes(first), 'it keeps its word');
  assert.deepEqual(phonesOf(desk), phonesOf(laptop));
});

test('the word that the phone linked on the later entry got lost: that PC says so when it is asked, and both stay', async () => {
  const { desk, laptop, mark, first, second } = await twice();
  onlyAnswers(laptop);
  (laptop.entries!.marks as unknown as { send(): void }).send = () => undefined; // what it says unasked does not arrive
  await link(laptop, second, mark);
  later(MINUTE, desk, laptop);
  const linkedAt = (pc: Pc) => pc.entries!.marks.of(row(desk, second)!.publicKey!).linkedAt;
  assert.equal(linkedAt(desk), undefined, 'the desk PC does not know of the link');
  const count = answering(laptop, (own) => { assert.equal(own.keeps, true, 'it keeps the first one, so its word alone would end the second'); return own; });
  await link(desk, first, mark);
  await level(desk, laptop);
  assert.equal(count.asked, 1);
  assert.equal(linkedAt(desk), linkedAt(laptop), 'now it does');
  assert.deepEqual(listed(desk, laptop), [[first, second], [first, second]]);
});

test('the first entry was paired again under its key at a PC the other one does not reach: one is left', async () => {
  const { desk, laptop, mark, keys, first, second } = await twice();
  await apart(desk, laptop);
  const fresh = await pair(desk, { about: { mark }, keys });
  assert.notEqual(fresh, first);
  later(SETTLE_MS + MINUTE, desk, laptop);
  await link(desk, fresh, mark);
  assert.deepEqual(phonesOf(desk), [second, fresh], 'its key came first, also under its new number: the other one is not ended alone');
  later(MINUTE, desk, laptop);
  await link(laptop, second, mark);
  assert.deepEqual(phonesOf(laptop), [second]);
  later(MINUTE, desk, laptop);
  await together(desk, laptop);
  assert.deepEqual(listed(desk, laptop), [[second], [second]]);
});

test('a phone that stands twice: the other PCs hear at once that a link began, and keep that entry', async () => {
  const { world, desk, laptop, mark, first, second } = await twice();
  const old = await makePc(world, 'Old laptop', 'http://10.0.0.4:47812');
  await join(old, desk);
  await level(desk, laptop, old);
  for (const pc of [desk, laptop]) await apart(pc, old); // it may end an entry too and neither can ask it: so both stay for now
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

test('the PC the phone links with does not reach every PC, another one does: that one asks them all, and the later entry goes', async () => {
  const { world, desk, laptop, mark, first } = await twice();
  const old = await makePc(world, 'Old laptop', 'http://10.0.0.4:47812');
  await join(old, desk);
  await level(desk, laptop, old);
  await apart(desk, old);
  const asked = [answering(desk, (own) => own), answering(old, (own) => own)];
  await link(desk, first, mark);
  await level(desk, laptop, old);
  assert.deepEqual(asked, [{ asked: 1 }, { asked: 1 }], 'both gave the laptop their word');
  assert.deepEqual(listed(desk, laptop, old), [[first], [first], [first]]);
});

test('which entry came later is the same everywhere, and a PC gives its word only for an entry it will keep', () => {
  const one: TwinRow = { key: 'a', user: 1, kind: 'phone', addedAt: 1000, saidAt: 1000, knownAt: 1000, mark: 'm' };
  const two: TwinRow = { ...one, key: 'b' };
  assert.deepEqual([cameLater(two, one), cameLater(one, two)], [true, false], 'made in the same moment: the keys decide');
  assert.equal(cameLater({ ...one, addedAt: 1001 }, two), true);

  const now = 1000 + 5 * SETTLE_MS;
  assert.equal(staysBeside(one, two, now), false, 'never used here: it would go as soon as the other one links');
  assert.equal(staysBeside(one, two, 1001), false, 'never used here, only too new to go yet: no word on that');
  assert.equal(staysBeside({ ...one, linkedAt: 1000 + SETTLE_MS }, two, now), false, 'used only while the other one was new');
  assert.equal(staysBeside({ ...one, linkedAt: 1000 + SETTLE_MS, online: true }, two, now), false, 'a link that is open now ends some day');
  assert.equal(staysBeside({ ...one, linkedAt: 1001 + SETTLE_MS }, two, now), true);
  assert.equal(staysBeside({ ...one, self: true }, two, now), true, 'a PC keeps itself');
});
