// 2.1.163 (22.12.2026): one device is one entry, from the pairing to every PC's list. PCs with their real change lists, marks
// and removals (pcs.ts) and phones that pair with the real messages: a phone installed again, one that got a second place,
// two phones of one model, one phone of two people, a member's own phone, the PC inside a phone, a PC set up again, a
// sibling company's leftover, and a PC from before.
// Owns: these assertions. Never: which rows are twins (devices/twins.test.ts), a real phone, or a data folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARKS_METHOD } from '../../../src/runtime/devices/marks.ts';
import { SETTLE_MS } from '../../../src/runtime/devices/twins.ts';
import { MARKS_NS } from '../../../src/runtime/numbers/merged.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { markOf } from '../../../src/shared/company/index.ts';
import { agent } from '../chat/harness.ts';
import { phoneKeys } from './phone.ts';
import { apart, company as companyOf, join, level, link, makePc, pair, phonesOf, row, together, unlink, type Pc, type PcOptions } from './pcs.ts';
import { World } from './rig.ts';
import { account } from './siblings.ts';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const world = () => new World({ realNumbers: true });
const company = (options?: { a?: PcOptions; b?: PcOptions }) => companyOf(world(), options);
const phone = (serial: string) => markOf('android', serial);
const later = (ms: number, ...pcs: Pc[]) => { for (const pc of pcs) pc.clock.advance(ms); };
const keyOf = (on: Pc, n: number) => row(on, n)!.publicKey!;
const signed = (on: Pc) => on.dev.company.state.removals().length;

/** The phone with this mark is used, then installed again: its first number and its new one, before the new one links. */
async function again(on: Pc, mark: string, ...pcs: Pc[]): Promise<{ old: number; fresh: number }> {
  const old = await pair(on, { about: { mark } });
  await link(on, old, mark);
  await level(...pcs);
  later(HOUR, ...pcs);
  await unlink(on, old);
  later(HOUR, ...pcs);
  const fresh = await pair(on, { about: { mark } });
  await level(...pcs);
  return { old, fresh };
}

test('a phone installed again is one entry on every PC, with a new number, once it links', async () => {
  const { a, b } = await company();
  const mark = await phone('one');
  const { old, fresh } = await again(a, mark, a, b);
  assert.ok(fresh > old, 'a new row has a new number');
  assert.deepEqual(phonesOf(a), [old, fresh], 'nothing ends before the new one is in use');

  later(1000, a, b);
  await link(a, fresh, mark);
  await level(a, b);
  for (const pc of [a, b]) {
    assert.deepEqual(phonesOf(pc), [fresh], `${pc.dev.name}: one entry`);
    assert.equal(row(pc, old)?.status, 'revoked', `${pc.dev.name}: the old row ended`);
    assert.equal(pc.dev.numbers.deviceNow(keyOf(a, old))?.n, fresh, `${pc.dev.name}: what names the old key leads to the entry that stayed`);
    assert.equal(pc.dev.numbers.deviceByKey(keyOf(a, old))?.n, old, `${pc.dev.name}: the old key keeps its own ended row`);
  }
  assert.equal(signed(a), 1, 'signed by the CEO\'s device: the old key stays out for good');
});

test('"Add to this device" on a phone the company still lists: its fresh key is one entry with the old one, once it links', async () => {
  const { a, b } = await company();
  const mark = await phone('one');
  const old = await pair(a, { about: { mark } });
  await link(a, old, mark);
  await level(a, b);
  later(HOUR, a, b);
  await unlink(a, old);
  const pub = phoneKeys().publicKey.export({ format: 'jwk' }).x!;
  const info = { id: 'dev_freshfresh01', pub, kind: 'phone' as const, addresses: [], name: a.dev.numbers.device(old)!.name };
  const grant = await a.dev.remote.linkPhone(info, { person: a.dev.numbers.user(1)!.name }, { mark });
  assert.ok(grant, 'one tap');
  await level(a, b);
  const fresh = a.dev.numbers.deviceByKey(pub)!.n;
  assert.deepEqual(phonesOf(a), [old, fresh], 'the old way in stays until the new one is in use');
  later(1000, a, b);
  await link(a, fresh, mark);
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual(phonesOf(pc), [fresh], `${pc.dev.name}: one entry`);
});
test('the phone keeps the id it uses now when two entries become one, also when that is the older entry', async () => {
  const { a, b } = await company();
  const mark = await phone('one');
  // it gets a second place it never uses, and goes on with the first
  const used = await pair(a, { about: { mark } });
  await link(a, used, mark);
  await level(a, b);
  const before = row(a, used)!;
  later(HOUR, a, b);
  const extra = await pair(a, { about: { mark } });
  await level(a, b);
  assert.deepEqual(phonesOf(a), [used, extra], 'not yet: the phone may still turn up on the new one');

  later(SETTLE_MS + 1000, a, b);
  await link(a, used, mark);
  await level(a, b);
  for (const pc of [a, b]) {
    assert.deepEqual(phonesOf(pc), [used], `${pc.dev.name}: the entry in use stays`);
    const now = row(pc, used)!;
    assert.deepEqual([now.id, now.publicKey, now.revokedAt], [before.id, before.publicKey, undefined], `${pc.dev.name}: under its id and key`);
    assert.equal(pc.dev.numbers.deviceNow(row(a, extra)!.id)?.ref, before.id, `${pc.dev.name}: the other id leads to it`);
  }

  // installed again: the id it pairs with now is the one that stays
  await unlink(a, used);
  later(HOUR, a, b);
  const fresh = await pair(a, { about: { mark } });
  const id = row(a, fresh)!.id;
  later(1000, a, b);
  await link(a, fresh, mark);
  await level(a, b);
  for (const pc of [a, b]) {
    assert.deepEqual(phonesOf(pc), [fresh]);
    assert.deepEqual([row(pc, fresh)!.id, row(pc, fresh)!.revokedAt], [id, undefined], `${pc.dev.name}: the id in use did not change`);
    assert.equal(pc.dev.numbers.deviceNow(before.id)?.ref, id);
  }
});

test('a PC whose clock runs ahead does not end the entry the phone was given just now', async () => {
  const w = world();
  const { a } = await companyOf(w);
  const fast = await makePc(w, 'Fast clock', 'http://10.0.0.3:47812');
  await join(fast, a);
  later(HOUR, fast);
  const mark = await phone('one');
  const old = await pair(a, { about: { mark } });
  await level(a, fast);
  await link(fast, old, mark);
  later(HOUR, a, fast);
  await unlink(fast, old);
  const fresh = await pair(a, { about: { mark } });
  await level(a, fast);
  await level(a, fast);
  for (const pc of [a, fast]) assert.deepEqual(phonesOf(pc), [old, fresh], `${pc.dev.name}: the new one gets its time`);
  later(1000, a, fast);
  await link(a, fresh, mark);
  await level(a, fast);
  for (const pc of [a, fast]) assert.deepEqual(phonesOf(pc), [fresh], `${pc.dev.name}: and is the one that stays`);
});

/**
 * One person's two PCs that do not reach each other: the phone pairs with the laptop, which goes to sleep with that link open,
 * and `gap` later once more with the desk PC, where it is used for four minutes. Twenty minutes on the laptop wakes up and
 * the two find each other; it notices the dead link before that (`noticed`) or after. `ahead`: how far its clock runs ahead.
 * Gives the key in use and the phone keys each PC then lists.
 */
async function pairedTwice(options: { gap: number; ahead?: number; noticed: boolean }) {
  const w = world();
  const desk = await makePc(w, 'Desk', 'http://10.0.0.1:47812', { setUp: true });
  const laptop = await makePc(w, 'Laptop', 'http://10.0.0.3:47812');
  await join(laptop, desk);
  await apart(desk, laptop);
  later(options.ahead ?? 0, laptop);
  const mark = await phone('one');
  const first = await pair(laptop, { about: { mark } });
  await link(laptop, first, mark);
  later(options.gap, desk, laptop);
  const second = await pair(desk, { about: { mark } });
  await link(desk, second, mark);
  later(4 * MINUTE, desk, laptop);
  await unlink(desk, second);
  later(20 * MINUTE, desk, laptop);
  const [left, used] = [keyOf(laptop, first), keyOf(desk, second)];
  if (options.noticed) await unlink(laptop, first);
  await together(desk, laptop);
  if (!options.noticed) await unlink(laptop, laptop.repo.list({ includeRevoked: true }).find((record) => record.publicKey === left)!.n!);
  await level(desk, laptop);
  return { used, listed: [desk, laptop].map((pc) => pc.dev.numbers.devices().filter((device) => device.kind === 'phone').map((device) => device.key)) };
}

test('a PC that slept and notices a dead link late does not end the entry the phone uses', async () => {
  const woken = await pairedTwice({ gap: 4 * MINUTE, noticed: true });
  assert.deepEqual(woken.listed, [[woken.used], [woken.used]], 'the one the phone left goes');
  const open = await pairedTwice({ gap: 4 * MINUTE, noticed: false });
  for (const keys of open.listed) {
    assert.ok(keys.includes(open.used), 'also while the dead link still looks open');
    assert.equal(keys.length, 2, 'the one whose link looks open stays too: it may be in use');
  }
});

test('a phone installed again keeps its new entry while a PC still shows the old link as open', async () => {
  const w = world();
  const desk = await makePc(w, 'Desk', 'http://10.0.0.1:47812', { setUp: true });
  const laptop = await makePc(w, 'Laptop', 'http://10.0.0.3:47812');
  await join(laptop, desk);
  const mark = await phone('one');
  const old = await pair(laptop, { about: { mark } });
  await link(laptop, old, mark); // this link dies, and the laptop does not notice
  await level(desk, laptop);
  later(HOUR, desk, laptop);
  const fresh = await pair(desk, { about: { mark } });
  await level(desk, laptop);
  later(SETTLE_MS + 5 * MINUTE, desk, laptop); // the phone was offline since
  await apart(desk, laptop);
  await together(desk, laptop); // the laptop tells that the old one is linked
  for (const pc of [desk, laptop]) assert.ok(phonesOf(pc).includes(fresh), `${pc.dev.name}: the new entry stays`);

  await link(desk, fresh, mark);
  await level(desk, laptop);
  for (const pc of [desk, laptop]) assert.equal(row(pc, fresh)?.revokedAt, undefined, `${pc.dev.name}: and the phone links with it`);
});

test('two PCs from one copied disk stay two while both are linked', async () => {
  const w = world();
  const a = await makePc(w, 'Alpha', 'http://10.0.0.1:47812', { setUp: true });
  const mark = await markOf('win32', 'the disk');
  const one = await makePc(w, 'One', 'http://10.0.0.3:47812', { mark });
  await join(one, a);
  later(HOUR, a, one);
  const two = await makePc(w, 'Two', 'http://10.0.0.4:47812', { mark });
  later(2 * HOUR, two);
  await join(two, a);
  await level(a, one, two);
  later(HOUR, a, one, two);
  await apart(a, two);
  await together(a, two);
  await level(a, one, two);
  assert.deepEqual(a.dev.numbers.devices().filter((device) => device.kind === 'pc').map((device) => device.ref),
    [a, one, two].map((pc) => pc.dev.identity.deviceId));
});

test('two PCs whose clocks are minutes apart keep the entry the phone uses', async () => {
  for (const [gap, ahead] of [[7, 3], [2, 3], [2, 6]] as const) for (const noticed of [true, false]) {
    const { used, listed } = await pairedTwice({ gap: gap * MINUTE, ahead: ahead * MINUTE, noticed });
    for (const keys of listed) assert.ok(keys.includes(used), `paired ${gap} minutes apart, clocks ${ahead} apart, noticed ${noticed ? 'before' : 'after'}`);
  }
});

test('two phones of one model stay two, and so does one phone two people use', async () => {
  const { a, b } = await company();
  const [one, two] = [await phone('one'), await phone('two')];
  const first = await pair(a, { about: { mark: one } });
  await link(a, first, one);
  await unlink(a, first);
  later(HOUR, a, b);
  const second = await pair(a, { about: { mark: two } });
  await link(a, second, two);
  await level(a, b);
  const bea = await pair(b, { about: { mark: one } }); // Bea on the first phone
  await link(b, bea, one);
  await level(a, b);
  later(HOUR, a, b);
  await link(a, second, two);
  await link(b, bea, one);
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual(phonesOf(pc), [first, second, bea], `${pc.dev.name}: all three stay`);
  assert.equal(signed(a), 0);
});

test('a member\'s PC ends the old entry of the member\'s own phone, never the CEO\'s', async () => {
  const { a, b } = await company({ a: { old: true } }); // the CEO's PC knows no marks: only the member's PC could act
  const [mine, boss] = [await phone('mine'), await phone('boss')];
  const { old, fresh } = await again(b, mine, a, b);
  const gone = await pair(a);
  await level(a, b);
  later(HOUR, a, b);
  const live = await pair(a);
  await level(a, b);
  later(1000, a, b);
  b.entries!.marks.says(keyOf(b, gone), boss);
  b.entries!.marks.says(keyOf(b, live), boss);
  await link(b, live, boss);
  await link(b, fresh, mine);
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual(phonesOf(pc), [fresh, gone, live], `${pc.dev.name}: only ${old} went`);
});

test('every PC of the company can tell a phone that said what it is from another one; only the PC it said it to has the words', async () => {
  const { a, b } = await company();
  const [mark, other] = [await phone('one'), await phone('two')];
  const n = await pair(a);
  await level(a, b);
  const key = keyOf(a, n);
  const told = ({ entries }: typeof a) => { const { marks } = entries!; return [marks.marked(key), marks.isDevice(key, mark), marks.isDevice(key, other), marks.saidBy(key)]; };
  assert.deepEqual([told(a), told(b)], [[false, false, false, undefined], [false, false, false, undefined]], 'it said nothing yet, so nobody can tell');
  await link(a, n, mark);
  await level(a, b);
  assert.deepEqual([told(a), told(b)], [[true, true, false, mark], [true, true, false, undefined]]);
});

test('a PC from before learns that the old entry went', async () => {
  const { a, b } = await company({ b: { old: true } });
  const mark = await phone('one');
  const { fresh } = await again(a, mark, a, b);
  later(1000, a, b);
  await link(a, fresh, mark);
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual(phonesOf(pc), [fresh], pc.dev.name);
});

test('the mark as said is in no table, and two companies keep different values for one phone', async () => {
  const mark = await phone('one');
  const keys = phoneKeys();
  const kept: Array<string | undefined> = [];
  for (const name of ['One', 'Two']) {
    const pc = await makePc(world(), name, 'http://10.0.0.1:47812', { setUp: true });
    const n = await pair(pc, { keys, about: { mark } });
    await link(pc, n, mark);
    kept.push(new KvRepo(pc.s.db).get<{ mark?: string }>(MARKS_NS, keyOf(pc, n))?.mark);
    const tables = pc.s.db.all<{ name: string }>('SELECT name FROM sqlite_master WHERE type = \'table\'');
    for (const table of tables) {
      const text = JSON.stringify(pc.s.db.all(`SELECT * FROM "${table.name}"`), (_key, value: unknown) => (typeof value === 'bigint' ? String(value) : value));
      assert.ok(!text.includes(mark), `${name}: not in ${table.name}`);
    }
  }
  assert.ok(kept[0] && kept[1], 'each company knows the phone again');
  assert.notEqual(kept[0], kept[1]);
});

test('the PC inside a phone is never merged and names the entry that stayed', async () => {
  const w = world();
  const { a } = await companyOf(w);
  const inside = await makePc(w, 'Linux part', 'http://10.0.0.3:47812');
  await join(inside, a);
  const mark = await phone('one');
  const old = await pair(a, { about: { mark } });
  inside.dev.mesh.updateSelf({ caps: { onPhone: row(a, old)!.id } });
  await link(a, old, mark);
  await level(a, inside);
  later(HOUR, a, inside);
  await unlink(a, old);
  later(HOUR, a, inside);
  const fresh = await pair(a, { about: { mark } });
  later(1000, a, inside);
  await link(a, fresh, mark);
  await level(a, inside);
  assert.deepEqual(phonesOf(a), [fresh]);
  assert.equal(inside.repo.self()?.caps.onPhone, row(a, fresh)!.id, 'its phone is the entry that stayed');
  const listed = a.dev.numbers.deviceByRef(inside.dev.identity.deviceId);
  assert.deepEqual([listed?.kind, listed?.removedAt], ['pc', undefined], 'and it is still there itself');
});

test('a PC set up again is one entry, and its agents are at home on the new one', async () => {
  const w = world();
  const a = await makePc(w, 'Alpha', 'http://10.0.0.1:47812', { setUp: true });
  const mark = await markOf('win32', 'the laptop');
  const before = await makePc(w, 'Laptop', 'http://10.0.0.3:47812', { mark });
  await join(before, a);
  const was = before.dev.identity.deviceId;
  a.org.add(agent('agt_1', 'Nora', { deviceId: was, homes: [a.dev.identity.deviceId, was] }));
  before.dev.off = true;
  before.dev.mesh.close();
  await level(a);

  later(HOUR, a, before);
  const now = await makePc(w, 'Laptop', 'http://10.0.0.4:47812', { mark });
  later(2 * HOUR, now);
  await join(now, a);
  later(1000, a, now);
  await level(a, now);
  const id = now.dev.identity.deviceId;
  const pcs = a.dev.numbers.devices().filter((device) => device.kind === 'pc').map((device) => device.ref);
  assert.deepEqual(pcs, [a.dev.identity.deviceId, id], 'the laptop stands there once');
  assert.deepEqual([a.org.get('agt_1')?.deviceId, a.org.get('agt_1')?.homes], [id, [a.dev.identity.deviceId, id]]);
});

test('another link to a PC that never went offline gets every mark again: what went into the old one last may be lost', async () => {
  const { a, b } = await company();
  await pair(a, { about: { mark: await phone('one') } });
  await level(a, b);
  const id = b.dev.identity.deviceId, { mesh } = a.dev, call = mesh.call.bind(mesh), sent: number[] = [];
  mesh.call = ((...args: Parameters<typeof call>) => { if (args[0] === id && args[1] === MARKS_METHOD) sent.push((args[2] as { marks: unknown[] }).marks.length); return call(...args); }) as typeof mesh.call;
  const upserted = async () => { a.s.bus.emit('device.upserted', mesh.list().find((device) => device.id === id)!); await level(a, b); };
  await upserted();
  assert.deepEqual(sent, [], 'the same link: nothing new to say');
  a.s.bus.emit('link.up', { deviceId: id });
  await upserted();
  await upserted();
  assert.equal(sent.length, 1);
  assert.ok(sent[0]! >= 1, 'with the mark of the phone');
});

test('a sibling company ends the entry its phone never used, by its keys; one that only looks alike stays', async (t) => {
  let second: Pc | undefined;
  const two = await makePc(world(), 'Two', 'http://10.0.0.9:47812', { setUp: true });
  const { app, siblings } = await account(t, two.dev, undefined, (key, mark, was) => second!.entries!.marks.sibling(key, mark, was));
  second = two;
  const one = await makePc(world(), 'One', 'http://10.0.0.1:47812', { setUp: true, siblings, app });
  const mark = await phone('one');
  const [keysBefore, keysNow] = [phoneKeys(), phoneKeys()];

  // the first install: both companies list it, the second one was never opened on the phone
  const old = await pair(one, { keys: keysBefore, about: { mark } });
  await link(one, old, mark);
  const orphan = await pair(two, { keys: keysBefore });
  const alike = await pair(two);
  await unlink(one, old);
  later(HOUR, one, two);

  // the second install is in use in both
  const fresh = await pair(one, { keys: keysNow, about: { mark } });
  const live = await pair(two, { keys: keysNow });
  later(1000, one, two);
  await link(two, live);
  assert.deepEqual(phonesOf(two), [orphan, alike, live], 'without a proof all stay');
  await link(one, fresh, mark);
  await level(one, two);
  assert.deepEqual(phonesOf(one), [fresh]);
  await link(one, fresh, mark); // its next link names the key it had before
  await level(one, two);
  assert.deepEqual(phonesOf(two), [orphan, alike, live], 'heard of only now: it gets its time');
  later(SETTLE_MS + 1000, one, two);
  await link(two, live);
  await level(one, two);
  assert.deepEqual(phonesOf(two), [alike, live], 'the leftover went, the other Pixel stays');
});

test('another phone took the place of one that never said its mark: a sibling company keeps the entry of the old one', async (t) => {
  let second: Pc | undefined;
  const two = await makePc(world(), 'Two', 'http://10.0.0.9:47812', { setUp: true });
  const { app, siblings } = await account(t, two.dev, undefined, (key, mark, was) => second!.entries!.marks.sibling(key, mark, was));
  second = two;
  const one = await makePc(world(), 'One', 'http://10.0.0.1:47812', { setUp: true, siblings, app });
  const mark = await phone('one');
  const [keysOld, keysNew] = [phoneKeys(), phoneKeys()];

  // an older app says no mark; its phone is listed in both companies and was never opened in the second one
  const old = await pair(one, { keys: keysOld });
  await link(one, old);
  const waiting = await pair(two, { keys: keysOld });
  await unlink(one, old);
  later(HOUR, one, two);

  // a new phone of the same model: "Replace the old …" was said in the first company, and only there
  const fresh = await pair(one, { keys: keysNew, about: { mark }, replace: true });
  assert.deepEqual(phonesOf(one), [fresh], 'replaced where the person said so');
  const live = await pair(two, { keys: keysNew });
  later(1000, one, two);
  await link(two, live);
  await link(one, fresh, mark);
  await level(one, two);
  later(SETTLE_MS + 1000, one, two);
  await link(two, live);
  await link(one, fresh, mark);
  await level(one, two);
  assert.deepEqual(phonesOf(two), [waiting, live], 'nobody took the old phone out of the second company');
});
