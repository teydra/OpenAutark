// 5.1.18 (23.12.2026): every person of a company takes out any device, and it is out on every PC, whoever's word brought it:
// a PC that joins later and runs an app from before, a device without a key, an older PC's mixed-up row of a phone, and the PC
// inside a phone whose phone was taken out by somebody who did not know that the two belong together. PCs as in pcs.ts.
// Owns: these assertions. Never: who may remove what (rules.ts, removal.test.ts), or a phone paired again (paired-again.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiveLists } from '../../../src/runtime/devices/sync/lists.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { markOf } from '../../../src/shared/company/index.ts';
import { apart, company as companyOf, join, level, link, makePc, pair, phonesOf, row, together, unlink, type Pc } from './pcs.ts';
import { phoneKeys } from './phone.ts';
import { World } from './rig.ts';

const HOUR = 3_600_000;
const HALF_A_MINUTE = 30_000;
const world = () => new World({ realNumbers: true });
const later = (ms: number, ...pcs: Pc[]): void => { for (const pc of pcs) pc.clock.advance(ms); };
const removalOf = (on: Pc, key: string) => on.dev.company.state.removals().find((one) => one.key === key);
const listed = (on: Pc, key: string): boolean => on.dev.numbers.devices().some((device) => device.key === key);
/** Each of these PCs looks at its list, as it does after a change of it and when its timer rings. */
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
    const says = async (entry: DeviceEntry): Promise<void> => {
      const said = JSON.parse(JSON.stringify(entry)) as DeviceEntry;
      if (way === 'the sync') await b.sync.core!.apply([{ k: 'devices', id: String(entry.n), l: l++, at: b.s.clock.now(), by: from, s: said as unknown as Record<string, unknown> }], b.sync.core!.peer(from)!, false);
      else await receiveLists(b.sync.core!, { users: a.dev.numbers.users(), devices: a.dev.numbers.devices({ withRemoved: true }).map((device) => (device.n === entry.n ? said : device)) }, from);
      await level(b);
    };
    const [left, now] = [old, fresh].map((n) => ({ ...b.dev.numbers.device(n)! })) as [DeviceEntry, DeviceEntry];
    await says({ ...now, ref: left.ref, removedAt: left.removedAt });
    assert.deepEqual(phonesOf(b), [fresh], 'under the row id of the earlier pairing');
    await says({ ...now, removedAt: now.addedAt - 1 });
    assert.deepEqual(phonesOf(b), [fresh], 'ended before it began');
    await says({ ...now, removedAt: now.addedAt + 1000 });
    assert.deepEqual(phonesOf(b), [], 'its own end');
  });
}

/** The CEO's PC, the member's and the PC inside a phone of the CEO; `of`: at whose PC that one joined, so whose it is. */
async function withInside(of: 'the CEO' | 'the member' = 'the CEO') {
  const w = world();
  const { a, b } = await companyOf(w);
  const inside = await makePc(w, 'Linux part', 'http://10.0.0.3:47812');
  await join(inside, of === 'the CEO' ? a : b);
  const mark = await markOf('android', 'one');
  const phone = await pair(a, { about: { mark } });
  await link(a, phone, mark);
  await level(a, b, inside);
  inside.dev.mesh.updateSelf({ caps: { onPhone: row(a, phone)!.id } });
  await level(a, b, inside);
  for (const pc of [a, b]) assert.equal(pc.repo.get(inside.dev.identity.deviceId)?.caps.onPhone, row(a, phone)!.id, `${pc.dev.name} knows where it runs`);
  later(HOUR, a, b, inside);
  return { w, a, b, inside, linux: inside.dev.company.selfKey, mark, phone, key: row(a, phone)!.publicKey! };
}

test('a phone taken out by a PC that did not know the PC inside it: that one leaves a minute later, as of the same moment', async () => {
  const { a, b, linux, key } = await withInside();
  b.dev.company.remove(key); // this key alone, as an app from before does it
  await level(a, b);
  for (const pc of [a, b]) assert.deepEqual([listed(pc, key), listed(pc, linux)], [false, true], pc.dev.name);
  later(HALF_A_MINUTE, a, b);
  await look(a, b);
  assert.ok(listed(a, linux) && listed(b, linux), 'not at once: its phone\'s row may have been merged into another');
  later(HALF_A_MINUTE, a, b);
  await look(a); // one PC that knows is enough
  await level(a, b);
  for (const pc of [a, b]) {
    assert.equal(listed(pc, linux), false, pc.dev.name);
    assert.equal(removalOf(pc, linux)?.at, removalOf(pc, key)?.at, pc.dev.name);
  }
});

test('the PC inside a phone that is another person\'s stays', async () => {
  const { a, b, linux, key } = await withInside('the member');
  b.dev.company.remove(key);
  await level(a, b);
  for (let i = 0; i < 2; i++) { later(HOUR, a, b); await look(a, b); }
  assert.ok(listed(a, linux) && listed(b, linux));
});

test('a phone taken out and paired again within the minute keeps the PC inside it', async () => {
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
  later(HALF_A_MINUTE, a, b, inside);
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

test('a phone\'s row that was merged into its new one takes nobody with it, though the PC inside is off and still names the old one', async () => {
  const { a, b, inside, linux, mark, phone, key } = await withInside();
  for (const pc of [a, b]) if (inside.dev.mesh.online(pc.dev.identity.deviceId)) await apart(inside, pc);
  inside.dev.off = true;
  await installedAgain(a, phone, mark, b);
  assert.ok(removalOf(a, key) && removalOf(b, key), 'the old row went by a signed removal');
  for (let i = 0; i < 2; i++) { later(HOUR, a, b); await look(a, b); }
  assert.ok(listed(a, linux) && listed(b, linux));
});

test('a PC that hears of the removal first and of the merge half a minute later keeps the PC inside', async () => {
  const { a, b, inside, linux, mark, phone, key } = await withInside();
  for (const pc of [a, b]) if (inside.dev.mesh.online(pc.dev.identity.deviceId)) await apart(inside, pc);
  inside.dev.off = true;
  await apart(a, b);
  await installedAgain(a, phone, mark);
  await b.dev.company.state.takeRemoval(b.dev.numbers, a.dev.company.confirmed(removalOf(a, key)!));
  await look(b);
  assert.equal(listed(b, key), false, 'the removal is here');
  later(HALF_A_MINUTE, a, b);
  await look(b);
  await together(a, b);
  for (let i = 0; i < 2; i++) { later(HOUR, a, b); await look(a, b); }
  assert.ok(listed(a, linux) && listed(b, linux));
});

test('a PC without a link to the one that merged the two rows hears it from another PC', async () => {
  const w = world();
  const a = await makePc(w, 'Alpha', 'http://10.0.0.1:47812', { setUp: true });
  const c = await makePc(w, 'Gamma', 'http://10.0.0.4:47812');
  const d = await makePc(w, 'Delta', 'http://10.0.0.5:47812');
  const inside = await makePc(w, 'Linux part', 'http://10.0.0.3:47812');
  for (const pc of [c, d, inside]) await join(pc, a);
  await level(a, c, d, inside);
  if (!c.dev.mesh.online(d.dev.identity.deviceId)) await together(c, d);
  const mark = await markOf('android', 'one');
  const phone = await pair(a, { about: { mark } });
  await link(a, phone, mark);
  inside.dev.mesh.updateSelf({ caps: { onPhone: row(a, phone)!.id } });
  await level(a, c, d, inside);
  const key = row(a, phone)!.publicKey!;
  for (const pc of [a, c, d]) if (inside.dev.mesh.online(pc.dev.identity.deviceId)) await apart(inside, pc);
  inside.dev.off = true;
  await apart(a, d);
  await installedAgain(a, phone, mark, c, d);
  assert.ok(!a.dev.mesh.online(d.dev.identity.deviceId) && removalOf(d, key), 'the removal came by way of Gamma');
  for (let i = 0; i < 2; i++) { later(HOUR, a, c, d); await look(d); }
  assert.ok(listed(d, inside.dev.company.selfKey));
});
