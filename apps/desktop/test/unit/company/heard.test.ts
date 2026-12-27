// What a PC heard and when (company/heard.ts), over the real lists exchange and sync of several PCs: a device goes with the one
// that brought it in after it was out, an end is told signed only, and a time ahead of now is not taken over. And what has to
// go on working: a PC that was off for a month, a clock an hour wrong, a phone paired again, the state of an app from before.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Removal } from '../../../src/shared/company/index.ts';
import type { Heard } from '../../../src/runtime/company/heard.ts';
import { receiveLists } from '../../../src/runtime/devices/sync/lists.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { apart, company as companyOf, join, level, makePc, pair, together, type Pc } from './pcs.ts';
import { phoneKeys } from './phone.ts';
import { World } from './rig.ts';

const HOUR = 3_600_000;
const MONTH = 30 * 24 * HOUR;
const YEAR_2100 = Date.UTC(2100, 0, 1);
const later = (ms: number, ...pcs: Pc[]): void => { for (const pc of pcs) pc.clock.advance(ms); };
const listed = (on: Pc, key: string): boolean => on.dev.numbers.devices().some((device) => device.key === key);
const removalOf = (on: Pc, key: string) => on.dev.company.state.removals().find((one) => one.key === key);
const online = (one: Pc, other: Pc): boolean => one.dev.mesh.online(other.dev.identity.deviceId);
/** `from` sends `to` its lists, as at a link-up. */
const lists = async (from: Pc, to: Pc): Promise<void> => {
  await receiveLists(to.sync.core!, { users: from.dev.numbers.users(), devices: from.dev.numbers.devices({ withRemoved: true }) }, from.dev.identity.deviceId);
  await level(from, to);
};
const split = async (one: Pc, other: Pc): Promise<void> => { if (online(one, other)) await apart(one, other); };

/** Alpha made the company, Beta is a member's PC, Gamma another one of Alpha's person; all linked and level. */
async function three(): Promise<{ w: World; a: Pc; b: Pc; c: Pc }> {
  const w = new World({ realNumbers: true });
  const { a, b } = await companyOf(w);
  const c = await makePc(w, 'Gamma', 'http://10.0.0.3:47812');
  await join(c, a);
  await level(a, b, c);
  for (const pc of [a, b, c]) for (const other of [a, b, c]) assert.ok(listed(pc, other.dev.company.selfKey), `${pc.dev.name} lists ${other.dev.name}`);
  return { w, a, b, c };
}
const keyOf = (pc: Pc): string => pc.dev.company.selfKey;

/** Alpha takes Beta out; Gamma was apart from Alpha and hears nothing of it yet, Beta neither. */
async function outUnheard(a: Pc, b: Pc, c: Pc): Promise<void> {
  await split(a, b);
  await split(a, c);
  a.dev.company.remove(keyOf(b));
  await level(a, b, c);
  assert.deepEqual([listed(a, keyOf(b)), listed(c, keyOf(b))], [false, true]);
}

/** Beta lists a phone nobody paired. */
function invent(b: Pc, addedAt: number): string {
  const key = phoneKeys().publicKey.export({ format: 'jwk' }).x!;
  const entry: DeviceEntry = { n: 77, user: b.dev.numbers.self()!.user, kind: 'phone', name: 'Fresh', key, commOnly: false, addedAt, ref: 'dev_phonefresh01' };
  b.dev.numbers.put({ list: 'devices', entry });
  return key;
}

for (const way of ['the sync', 'the lists'] as const) {
  test(`a phone that a PC taken out brings to another PC by ${way} goes there with that PC, and reaches no other`, async () => {
    const { a, b, c } = await three();
    later(HOUR, a, b, c);
    await outUnheard(a, b, c);
    later(HOUR, a, b, c);
    if (way === 'the lists') await split(b, c);
    const fresh = invent(b, b.s.clock.now() - 1.5 * HOUR);
    if (way === 'the lists') await lists(b, c); else await level(b, c);
    assert.equal(listed(c, fresh), true, 'Gamma cannot know yet');
    await split(b, c);
    await together(a, c);
    for (const pc of [a, c]) assert.deepEqual([listed(pc, keyOf(b)), listed(pc, fresh)], [false, false], pc.dev.name);
    for (const pc of [a, c]) assert.deepEqual([listed(pc, keyOf(a)), listed(pc, keyOf(c))], [true, true], pc.dev.name);
  });
}

test('honest: a phone the PC that tells of the removal had in its list before stays, whoever brought it here', async () => {
  const { a, b, c } = await three();
  await split(a, c);
  await split(b, c);
  const { key } = b.dev.numbers.device(await pair(b))!; // a phone of the member, whom Beta may bring it for
  await level(a, b);
  assert.deepEqual([listed(a, key), listed(c, key)], [true, false]);
  later(HOUR, a, b, c);
  await outUnheard(a, b, c);
  later(HOUR, a, b, c);
  await lists(b, c);
  assert.equal(listed(c, key), true, 'Beta brought it');
  await together(a, c);
  for (const pc of [a, c]) assert.deepEqual([listed(pc, keyOf(b)), listed(pc, key)], [false, true], pc.dev.name);
});

test('what a PC that was out took out is not carried on, neither signed nor by the lists or the sync', async () => {
  const { w, a, b, c } = await three();
  const d = await makePc(w, 'Delta', 'http://10.0.0.4:47812');
  await join(d, a);
  await level(a, b, c, d);
  for (const pc of [a, b, c]) await split(pc, d);
  later(HOUR, a, b, c, d);
  await outUnheard(a, b, c);
  later(HOUR, a, b, c, d);
  b.dev.company.remove(keyOf(d));
  await level(b, c);
  assert.equal(listed(c, keyOf(d)), false, 'Gamma believes Beta still');
  await split(b, c);
  await together(a, c);
  assert.equal(listed(c, keyOf(b)), false);
  await split(a, c);
  await together(a, c);
  assert.equal(listed(a, keyOf(d)), true, 'Delta stays on Alpha');
  assert.equal(removalOf(a, keyOf(d)), undefined);
});

test('a PC that never met a device does not store it as one that left, on the lists of a PC that heard so from one that was out', async () => {
  const { a, b, c } = await three();
  await split(a, b);
  await split(a, c);
  const { key } = c.dev.numbers.device(await pair(c))!;
  await level(b, c);
  assert.deepEqual([a, b, c].map((pc) => listed(pc, key!)), [false, true, true], 'Alpha never met the phone');
  later(HOUR, a, b, c);
  a.dev.company.remove(keyOf(b));
  await level(a, b, c);
  later(HOUR, a, b, c);
  b.dev.company.remove(key!);
  await level(b, c);
  assert.equal(listed(c, key!), false, 'Gamma believes Beta still');
  await split(b, c);
  await together(a, c);
  assert.equal(listed(c, keyOf(b)), false);
  assert.equal(a.dev.numbers.devices({ withRemoved: true }).find((device) => device.key === key)?.removedAt, undefined);
});

test('an end that a CEO\'s PC taken out says by a plain line of the sync reaches one PC at most', async () => {
  const { w, a, b, c } = await three();
  const phone = b.dev.numbers.device(await pair(b))!.key;
  const d = await makePc(w, 'Delta', 'http://10.0.0.4:47812');
  await join(d, a);
  await level(a, b, c, d);
  const ends = [keyOf(b), phone];
  for (const key of ends) assert.deepEqual([a, c, d].map((pc) => listed(pc, key)), [true, true, true]);
  later(HOUR, a, b, c, d);
  a.dev.off = b.dev.off = true; // no new dial can undo the split
  for (const [one, other] of [[a, b], [a, c], [a, d], [b, c], [b, d]] as const) await split(one, other);
  await together(c, d); // only these two can talk; the rig does not fire the mesh retry timers
  a.dev.company.remove(keyOf(d));
  later(HOUR, a, b, c, d);
  for (const key of ends) d.dev.numbers.put({ list: 'devices', entry: { ...d.dev.numbers.deviceByKey(key)!, removedAt: d.s.clock.now() } });
  await level(c, d);
  assert.deepEqual(ends.map((key) => listed(c, key)), [false, false], 'Gamma believes Delta still');
  await split(c, d);
  a.dev.off = b.dev.off = false;
  await together(a, c);
  await split(a, c);
  await together(a, c);
  for (const pc of [a, c]) assert.equal(listed(pc, keyOf(d)), false, pc.dev.name);
  assert.deepEqual(ends.map((key) => listed(a, key)), [true, true], 'Alpha keeps both');
});

test('who signs a removal answers for it, whatever it says beside it about whose word it was and when it was heard', async () => {
  const { w, a, b, c } = await three();
  const d = await makePc(w, 'Delta', 'http://10.0.0.4:47812');
  await join(d, a);
  await level(a, b, c, d);
  for (const pc of [a, b, c]) await split(pc, d);
  later(HOUR, a, b, c, d);
  await outUnheard(a, b, c);
  later(HOUR, a, b, c, d);
  const [byAlpha] = a.dev.company.state.removals(); // a sound word of another device, about something else
  const at = b.s.clock.now() - 1.5 * HOUR;
  const removed = b.dev.company.confirmed({ key: keyOf(d), at, by: '', sig: '' });
  await c.dev.company.state.receive({ removed: [removed], words: [{ key: keyOf(d), at, heard: at, through: [byAlpha] }] }, keyOf(b));
  assert.equal(listed(c, keyOf(d)), false, 'Gamma believes Beta still');
  await split(b, c);
  await together(a, c);
  assert.deepEqual([listed(a, keyOf(d)), listed(c, keyOf(b))], [true, false]);
  assert.equal(c.dev.company.state.said().some((one) => one.key === keyOf(d)), false, 'nor does Gamma tell it on now');
});

test('a phone dated far ahead has today\'s time where the sync brings it, the PCs come to rest, and it can be taken out', async () => {
  const { a, b, c } = await three();
  later(1000, c);
  const fresh = invent(b, YEAR_2100);
  await level(a, b, c);
  for (const pc of [a, c]) assert.ok(pc.dev.numbers.deviceByKey(fresh)!.addedAt <= pc.s.clock.now(), pc.dev.name);
  later(HOUR, a, b, c);
  a.dev.company.remove(keyOf(b));
  await level(a, c);
  later(HOUR, a, b, c);
  c.dev.company.remove(fresh);
  await level(a, c);
  for (const pc of [a, c]) assert.equal(listed(pc, fresh), false, pc.dev.name);
  await split(a, c);
  await together(a, c);
  for (const pc of [a, c]) assert.equal(listed(pc, fresh), false, `${pc.dev.name}, linked again`);
});

for (const [clock, wrong] of [['right', 0], ['an hour behind', -HOUR], ['an hour ahead', HOUR]] as const) {
  test(`honest: a PC that was off for a month, its clock ${clock}, hears what was removed, paired and paired again`, async () => {
    const { a, b, c } = await three();
    const keys = phoneKeys();
    const again = a.dev.numbers.device(await pair(a, { keys }))!.key;
    await level(a, b, c);
    assert.equal(listed(c, again), true);
    await split(a, c);
    await split(b, c);
    later(HOUR, a, b, c);
    b.dev.company.remove(again);
    await level(a, b);
    later(HOUR, a, b, c);
    assert.equal(a.dev.numbers.device(await pair(a, { keys }))!.key, again);
    const newer = a.dev.numbers.device(await pair(a))!.key;
    await level(a, b);
    later(HOUR, a, b, c);
    a.dev.company.remove(keyOf(b));
    await level(a, b);
    later(MONTH, a, c);
    later(wrong, c);
    await together(a, c);
    const state = (pc: Pc) => [keyOf(a), keyOf(b), keyOf(c), again, newer].map((key) => listed(pc, key));
    assert.deepEqual([state(a), state(c)], [[true, false, true, true, true], [true, false, true, true, true]]);
    await split(a, c);
    await together(a, c);
    assert.deepEqual([state(a), state(c)], [[true, false, true, true, true], [true, false, true, true, true]], 'and it stays so');
  });
}

for (const [notes, change] of [
  ['without any notes', (kv: KvRepo): void => { kv.delete('company', 'heard'); kv.delete('company', 'brought'); }],
  ['with notes about a removal it has replaced since', (kv: KvRepo): void => {
    const heard = kv.get<Record<string, Heard>>('company', 'heard') ?? {};
    const [removal] = kv.get<Removal[]>('company', 'removals')!;
    kv.set('company', 'heard', Object.fromEntries(Object.entries(heard).map(([key, note]) => [key, { ...note, of: note.of! - 1, at: YEAR_2100, first: { removal: { ...removal, at: 0 }, at: 0 } }])), 1);
  }],
] as const) {
  test(`the state of an app from before, ${notes}: its removals stand and are told on`, async () => {
    const { a, b, c } = await three();
    await split(a, c);
    await split(b, c);
    later(HOUR, a, b, c);
    a.dev.company.remove(keyOf(b));
    await level(a, b);
    change(new KvRepo(a.s.db));
    assert.equal(a.dev.company.state.said().some((one) => one.key === keyOf(b)), true);
    later(HOUR, a, b, c);
    await together(a, c);
    for (const pc of [a, c]) assert.deepEqual([listed(pc, keyOf(a)), listed(pc, keyOf(b)), listed(pc, keyOf(c))], [true, false, true], pc.dev.name);
  });
}
