// 5.1.18 (23.12.2026): every person of a company takes out any device, and it is out on every PC, whoever's word brought it:
// a PC that joins later and runs an app from before, a device without a key, and an older PC's mixed-up row of a phone; the PC
// inside a phone never leaves by a removal of the phone alone; two devices that take each other out, and more removals than a PC
// keeps, also with a clock that is behind. PCs as in pcs.ts.
// Owns: these assertions. Never: who may remove what (rules.ts, removal.test.ts), or a phone paired again (paired-again.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removeDevice } from '../../../src/runtime/devices/remove.ts';
import { publicDevice } from '../../../src/runtime/devices/repo.ts';
import { receiveLists } from '../../../src/runtime/devices/sync/lists.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { markOf } from '../../../src/shared/company/index.ts';
import { apart, company as companyOf, join, level, link, makePc, pair, phonesOf, row, together, unlink, type Pc } from './pcs.ts';
import { phoneKeys, type PhoneKeys } from './phone.ts';
import { World } from './rig.ts';

const HOUR = 3_600_000;
const world = () => new World({ realNumbers: true });
const later = (ms: number, ...pcs: Pc[]): void => { for (const pc of pcs) pc.clock.advance(ms); };
const removalOf = (on: Pc, key: string) => on.dev.company.state.removals().find((one) => one.key === key);
const listed = (on: Pc, key: string): boolean => on.dev.numbers.devices().some((device) => device.key === key);
/** Each of these PCs looks at its list, as it does after a change of it. */
const look = async (...pcs: Pc[]): Promise<void> => { for (const pc of pcs) pc.entries!.marks.phone('', false); await level(...pcs); };

test('a PC that joins at the CEO\'s PC hears what a member took out signed by the CEO\'s PC: an app from before believes no other', async () => {
  const w = world();
  const { a, b } = await companyOf(w);
  const phone = await pair(a);
  await level(a, b);
  const { key } = b.dev.numbers.device(phone)!;
  b.dev.company.remove(key);
  await level(a, b);
  assert.equal(removalOf(a, key)?.by, b.dev.company.selfKey, 'kept as the member\'s PC signed it');
  const c = await makePc(w, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a);
  assert.equal(removalOf(c, key)?.by, a.dev.company.selfKey);
  assert.equal(removalOf(c, key)?.at, removalOf(b, key)?.at, 'of the same moment');
});

test('a browser, which has no key to sign away, is out on the CEO\'s PC by a member\'s word', async () => {
  const { a, b } = await companyOf(world());
  const n = 40;
  a.dev.numbers.put({ list: 'devices', entry: { n, user: a.dev.numbers.self()!.user, kind: 'web', name: 'Browser', key: '', commOnly: false, addedAt: a.s.clock.now(), ref: 'dev_browser00001' } });
  await level(a, b);
  assert.equal(b.dev.numbers.device(n)?.name, 'Browser');
  later(1000, a, b);
  b.dev.numbers.put({ list: 'devices', entry: { ...b.dev.numbers.device(n)!, removedAt: b.s.clock.now() } });
  await level(a, b);
  for (const pc of [a, b]) assert.equal(pc.dev.numbers.device(n)?.removedAt, b.s.clock.now(), pc.dev.name);
});

for (const way of ['the sync', 'the lists'] as const) {
  test(`an older PC says by ${way} that a phone's new pairing ended when its earlier one did: it stays in, and goes when it is really taken out`, async () => {
    const { a, b } = await companyOf(world());
    const keys = phoneKeys();
    const old = await pair(a, { keys });
    await level(a, b);
    later(HOUR, a, b);
    const fresh = await pair(a, { keys });
    await level(a, b);
    const from = a.dev.identity.deviceId;
    let l = 9_000;
    const says = async (entry: DeviceEntry, by = way): Promise<void> => {
      const said = JSON.parse(JSON.stringify(entry)) as DeviceEntry;
      if (by === 'the sync') await b.sync.core!.apply([{ k: 'devices', id: String(entry.n), l: l++, at: b.s.clock.now(), by: from, s: said as unknown as Record<string, unknown> }], b.sync.core!.peer(from)!, false);
      else await receiveLists(b.sync.core!, { users: a.dev.numbers.users(), devices: a.dev.numbers.devices({ withRemoved: true }).map((device) => (device.n === entry.n ? said : device)) }, from);
      await level(b);
    };
    const [left, now] = [old, fresh].map((n) => ({ ...b.dev.numbers.device(n)! })) as [DeviceEntry, DeviceEntry];
    await says({ ...now, ref: left.ref, removedAt: left.removedAt });
    assert.deepEqual(phonesOf(b), [fresh], 'under the row id of the earlier pairing');
    await says({ ...now, removedAt: now.addedAt - 1 });
    assert.deepEqual(phonesOf(b), [fresh], 'ended before it began');
    await says({ ...now, removedAt: now.addedAt + 1000 }, 'the sync'); // the lists end no row that is held already
    assert.deepEqual(phonesOf(b), [], 'its own end');
  });
}

test('a PC that hears of a phone\'s new pairing first from an older PC, which ended it by the old removal, has it once the PC that paired it says so', async () => {
  const { a, b } = await companyOf(world());
  const keys = phoneKeys();
  const old = await pair(a, { keys });
  await level(a, b);
  later(HOUR, a, b);
  a.dev.company.remove(row(a, old)!.publicKey!);
  await level(a, b);
  await apart(a, b);
  later(HOUR, a, b);
  const fresh = await pair(a, { keys });
  const { removedAt } = a.dev.numbers.device(old)!;
  assert.ok(removedAt! < a.dev.numbers.device(fresh)!.addedAt);
  const devices = a.dev.numbers.devices({ withRemoved: true }).map((device) => (device.n === fresh ? { ...device, removedAt } : device));
  await receiveLists(b.sync.core!, JSON.parse(JSON.stringify({ users: a.dev.numbers.users(), devices })), a.dev.identity.deviceId);
  assert.equal(b.dev.numbers.device(fresh), undefined, 'not taken as one that left');
  await together(a, b);
  assert.deepEqual(phonesOf(b), [fresh]);
});

test('a phone that leaves at a PC whose clock is behind is out on the other PC too', async () => {
  const { a, b } = await companyOf(world());
  const phone = await pair(b);
  await level(a, b);
  assert.deepEqual(phonesOf(a), [phone]);
  b.clock.advance(-HOUR);
  await b.pwa.revoke(row(b, phone)!.id);
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual(phonesOf(pc), [], pc.dev.name);
});

/** A person takes this device out on that PC, as Settings › Devices does (rpc/handlers/devices.ts): the PC inside a phone goes with it. */
const takeOut = (on: Pc, n: number) => removeDevice(publicDevice(row(on, n)!), {
  list: () => on.repo.list().map(publicDevice), keyOf: (id) => on.repo.get(id)?.publicKey,
  everywhere: (key) => { on.dev.company.remove(key); }, phone: (id) => on.pwa.revoke(id), pc: (id) => on.dev.mesh.revoke(id),
});

/** The CEO's PC, the member's and the PC inside a phone of the CEO, linked with both. */
async function insideOn(keys?: PhoneKeys) {
  const w = world();
  const { a, b } = await companyOf(w);
  const inside = await makePc(w, 'Linux part', 'http://10.0.0.3:47812');
  await join(inside, a);
  const mark = await markOf('android', 'one');
  const phone = await pair(a, { about: { mark }, ...(keys ? { keys } : {}) });
  await link(a, phone, mark);
  await level(a, b, inside);
  inside.dev.mesh.updateSelf({ caps: { onPhone: row(a, phone)!.id } });
  await level(a, b, inside);
  for (const pc of [a, b]) assert.equal(pc.repo.get(inside.dev.identity.deviceId)?.caps.onPhone, row(a, phone)!.id, `${pc.dev.name} knows where it runs`);
  later(HOUR, a, b, inside);
  return { a, b, inside, linux: inside.dev.company.selfKey, mark, phone, key: row(a, phone)!.publicKey! };
}

/** The same, and the PC inside the phone is off from then on. */
async function withInside(keys?: PhoneKeys) {
  const all = await insideOn(keys);
  const { a, b, inside } = all;
  for (const pc of [a, b]) if (inside.dev.mesh.online(pc.dev.identity.deviceId)) await apart(inside, pc);
  inside.dev.off = true;
  return all;
}

test('a phone taken out by its key alone, as an app from before does it: the PC inside it stays listed, however long, and is taken out by hand', async () => {
  const { a, b, linux, key } = await withInside();
  b.dev.company.remove(key);
  await level(a, b);
  for (let i = 0; i < 2; i++) { later(HOUR, a, b); await look(a, b); }
  for (const pc of [a, b]) assert.deepEqual([listed(pc, key), listed(pc, linux)], [false, true], pc.dev.name);
  b.dev.company.remove(linux);
  await level(a, b);
  for (const pc of [a, b]) assert.equal(listed(pc, linux), false, pc.dev.name);
});

test('a phone taken out and paired again later keeps the PC inside it, which then names the new pairing', async () => {
  const w = world();
  const { a, b } = await companyOf(w);
  const inside = await makePc(w, 'Linux part', 'http://10.0.0.3:47812');
  await join(inside, a);
  const keys = phoneKeys();
  const old = await pair(a, { keys });
  inside.dev.mesh.updateSelf({ caps: { onPhone: row(a, old)!.id } });
  await level(a, b, inside);
  later(HOUR, a, b, inside);
  b.dev.company.remove(row(a, old)!.publicKey!);
  await level(a, b, inside);
  later(HOUR, a, b, inside);
  const fresh = await pair(a, { keys });
  await level(a, b, inside);
  for (let i = 0; i < 2; i++) { later(HOUR, a, b, inside); await look(a, b); }
  for (const pc of [a, b]) assert.ok(listed(pc, inside.dev.company.selfKey), pc.dev.name);
  assert.equal(inside.repo.self()?.caps.onPhone, row(a, fresh)!.id, 'it names the new pairing');
});

/** The phone is installed again and used: its old row is merged into the new one at `a`. */
async function installedAgain(a: Pc, phone: number, mark: string, ...pcs: Pc[]): Promise<number> {
  await unlink(a, phone);
  later(HOUR, a, ...pcs);
  const fresh = await pair(a, { about: { mark } });
  later(1000, a, ...pcs);
  await link(a, fresh, mark);
  await level(a, ...pcs);
  assert.deepEqual(phonesOf(a), [fresh], 'one entry');
  return fresh;
}

test('a phone\'s row that was merged into its new one takes nobody with it, also where the removal arrives hours before the word of the merge', async () => {
  const { a, b, linux, mark, phone, key } = await withInside();
  await apart(a, b);
  await installedAgain(a, phone, mark);
  await b.dev.company.state.takeRemoval(b.dev.numbers, a.dev.company.confirmed(removalOf(a, key)!));
  for (let i = 0; i < 2; i++) { later(HOUR, a, b); await look(a, b); }
  assert.deepEqual([listed(b, key), b.entries!.marks.mergedAway(key)], [false, false], 'the removal is here, the word is not');
  assert.ok(listed(a, linux) && listed(b, linux));
  await together(a, b);
  for (let i = 0; i < 2; i++) { later(HOUR, a, b); await look(a, b); }
  assert.ok(listed(a, linux) && listed(b, linux));
});

test('a phone that was replaced by another and then paired anew under its old key is not taken for the replaced one', async () => {
  const keys = phoneKeys();
  const { a, b, phone, key } = await withInside(keys);
  await unlink(a, phone);
  later(HOUR, a, b); // a phone in use a moment ago is not replaced
  const other = await pair(a, { replace: true, about: { mark: await markOf('android', 'two') } });
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual([phonesOf(pc), pc.entries!.marks.mergedAway(key)], [[other], true], pc.dev.name);
  later(HOUR, a, b);
  const again = await pair(a, { keys });
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual([phonesOf(pc), pc.entries!.marks.mergedAway(key)], [[other, again], false], pc.dev.name);
  later(HOUR, a, b);
  b.dev.company.remove(key);
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual([phonesOf(pc), pc.entries!.marks.mergedAway(key)], [[other], false], 'taken out by a person');
});

for (const says of ['another mark', 'no mark'] as const) {
  test(`the PC inside a phone that was replaced by one with ${says} stays its own phone's, and goes with that one only`, async () => {
    const keys = phoneKeys();
    const { a, b, inside, linux, mark, phone } = await insideOn(keys);
    await unlink(a, phone);
    later(HOUR, a, b, inside);
    const two = says === 'no mark' ? undefined : await markOf('android', 'two');
    const other = await pair(a, { replace: true, ...(two ? { about: { mark: two } } : {}) });
    await link(a, other, two);
    await level(a, b, inside);
    assert.deepEqual([phonesOf(a), phonesOf(b)], [[other], [other]], 'replaced');
    assert.equal(inside.repo.self()?.caps.onPhone, row(a, phone)!.id, 'the other phone is not the one it runs in');
    later(HOUR, a, b, inside);
    const again = await pair(a, { keys, about: { mark } });
    await level(a, b, inside);
    assert.equal(inside.repo.self()?.caps.onPhone, row(a, again)!.id, 'its phone is back');
    await takeOut(b, other);
    await level(a, b, inside);
    for (const pc of [a, b]) assert.deepEqual([phonesOf(pc), listed(pc, linux)], [[again], true], pc.dev.name);
    await takeOut(b, again);
    await level(a, b);
    for (const pc of [a, b]) assert.deepEqual([phonesOf(pc), listed(pc, linux)], [[], false], `${pc.dev.name}: a lost phone holds both`);
  });
}

test('two devices take each other out: where a PC hears one word first, the other counts no more; both are out once two PCs meet that heard them in another order', async () => {
  const w = world();
  const { a, b } = await companyOf(w);
  const [c, d] = [await makePc(w, 'Gamma', 'http://10.0.0.3:47812'), await makePc(w, 'Delta', 'http://10.0.0.4:47812')];
  for (const pc of [c, d]) await join(pc, a);
  await level(a, b, c, d);
  if (c.dev.mesh.online(d.dev.identity.deviceId)) await apart(c, d);
  const says = (by: Pc, of: Pc) => by.dev.company.confirmed({ key: of.dev.company.selfKey, at: by.s.clock.now() + HOUR, by: '', sig: '' });
  const [byA, byB] = [says(a, b), says(b, a)];
  for (const pc of [a, b]) for (const other of [c, d]) if (pc.dev.mesh.online(other.dev.identity.deviceId)) await apart(pc, other);
  a.dev.off = b.dev.off = true;
  const hears = async (on: Pc, ...removals: typeof byA[]) => { const out: boolean[] = []; for (const one of removals) out.push(await on.dev.company.state.takeRemoval(on.dev.numbers, one)); return out; };
  assert.deepEqual(await hears(c, byA, byB), [true, false]);
  assert.deepEqual(await hears(d, byB, byA), [true, false]);
  const there = (on: Pc) => [a, b].map((pc) => listed(on, pc.dev.company.selfKey));
  assert.deepEqual([there(c), there(d)], [[true, false], [false, true]]);
  await together(c, d);
  assert.deepEqual([there(c), there(d)], [[false, false], [false, false]]);
});

test('of more removals than a PC keeps, every PC keeps the same ones, and none is news to the other for good', async () => {
  const { a, b } = await companyOf(world());
  const phone = await pair(a);
  await level(a, b);
  later(HOUR, a, b);
  const { key } = a.dev.numbers.device(phone)!;
  const old = b.dev.company.confirmed({ key: key!, at: b.s.clock.now(), by: '', sig: '' });
  const many = Array.from({ length: 300 }, (_, i) => ({ key: `key-${i}`, at: b.s.clock.now() + HOUR + (i >> 1), by: 'one', sig: 'one' }));
  const [ofA, ofB] = [a.dev.company.state, b.dev.company.state];
  for (const one of many) ofA.keepRemoval(one);
  for (const one of [...many].reverse()) ofB.keepRemoval(one);
  assert.equal(ofA.removals().length, 256);
  assert.deepEqual(ofA.removals(), ofB.removals());
  for (const one of many) assert.notEqual(ofA.keepRemoval(one), 'kept', one.key);
  assert.equal(await ofA.takeRemoval(a.dev.numbers, old), false, 'too old to be kept, so it is not passed on');
  assert.equal(listed(a, key!), false, 'and yet it counts');
});

test('a member\'s PC whose clock is behind takes a CEO\'s PC out after more removals than a PC keeps: it is out on the others too', async () => {
  const w = world();
  const { a, b } = await companyOf(w);
  const c = await makePc(w, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a);
  await level(a, b, c);
  const { selfKey } = c.dev.company;
  assert.ok(listed(a, selfKey) && listed(b, selfKey));
  for (const pc of [a, b]) for (let i = 0; i < 300; i++) pc.dev.company.state.keepRemoval({ key: `key-${i}`, at: b.s.clock.now() + i, by: 'one', sig: 'one' });
  b.clock.advance(-HOUR);
  b.dev.company.remove(selfKey);
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual([listed(pc, selfKey), removalOf(pc, selfKey) !== undefined], [false, true], pc.dev.name);
});
