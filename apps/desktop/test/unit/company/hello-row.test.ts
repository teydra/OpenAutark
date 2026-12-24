// The signed row a device shows in its hello (company/trust.ts) admits it only when the device that signed it may bring a
// device of that person (company/rules.ts mayPlace) – the same rule as for the lists and the sync
// (../devices/entry-from-its-person.test.ts) –, with real signatures and the real numbers island.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { harness } from '../chat/harness.ts';
import { silentLog } from '../devices/fakes.ts';
import { record } from '../devices/sync-net.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import type { DeviceEntry, UserEntry } from '../../../src/runtime/numbers/types.ts';
import { admitByRow } from '../../../src/runtime/company/trust.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { rowText, type RowBody, type RowUser, type SignedRow } from '../../../src/shared/company/index.ts';

interface Pc { key: string; ref: string; secret: KeyObject }
function made(name: string): Pc {
  const pair = generateKeyPairSync('ed25519');
  return { key: pair.publicKey.export({ format: 'jwk' }).x!, ref: `dev_${name.padEnd(12, '0')}`, secret: pair.privateKey };
}
const [STAN, LENA, MAX, NEW] = [1, 2, 3, 6];
const user = (n: number, ref: string, role: 'ceo' | 'member' = 'member'): RowUser => ({ n, kind: 'human', name: ref, role, ref, addedAt: n });
const PEOPLE = [user(STAN, 'human', 'ceo'), user(LENA, 'per_lena', 'ceo'), user(MAX, 'per_max')];
const [stan, lena, max, fresh] = ['stan', 'lena', 'max', 'fresh'].map(made);
const PCS: Array<[Pc, number]> = [[stan, STAN], [lena, LENA], [max, MAX]];

/** The numbers of the PC of user `self`, and whether the hello of `fresh` with a row signed by `by` for `forUser` is taken there. */
function at(self: number) {
  const h = harness();
  const mine = PCS[self - 1][0];
  new DevicesRepo(h.db).upsert(record(mine.ref, { self: true, publicKey: mine.key }));
  const numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true });
  numbers.join({
    users: PEOPLE.map((entry): UserEntry => ({ ...entry, status: 'active' })),
    devices: PCS.map(([pc, n]): DeviceEntry => ({ n, user: n, kind: 'pc', name: pc.ref, key: pc.key, commOnly: false, addedAt: 100 + n, ref: pc.ref })),
  }, { user: self, device: self });
  const hello = (by: Pc, forUser: RowUser | number, kind: 'pc' | 'phone' = 'pc') => {
    const n = typeof forUser === 'number' ? forUser : forUser.n;
    const body: RowBody = { device: { n: 9, user: n, kind, name: 'Fresh', key: fresh.key, ref: fresh.ref, addedAt: 500 }, ...(typeof forUser === 'number' ? {} : { user: forUser }) };
    const row: SignedRow = { ...body, by: by.key, sig: sign(null, Buffer.from(rowText(body, by.key), 'utf8'), by.secret).toString('base64url') };
    return admitByRow({ db: h.db, numbers, log: silentLog }, [row], fresh.key, fresh.ref, kind);
  };
  /** `fresh` was taken out of the company at this time, as this PC keeps it. */
  const takenOut = (time: number): void => { new KvRepo(h.db).set('company', 'removals', [{ key: fresh.key, at: time, by: stan.key, sig: 'checked as it came in' }], 1); };
  return { numbers, hello, takenOut };
}

for (const kind of ['pc', 'phone'] as const) {
  test(`a ${kind}'s row signed by a member's PC admits it as that member's, never as another person's`, async () => {
    for (const forUser of [PEOPLE[0], PEOPLE[1], STAN, LENA, 77, user(MAX, 'human')]) {
      const pc = at(STAN);
      assert.equal(await pc.hello(max, forUser, kind), false, JSON.stringify(forUser));
      assert.equal(pc.numbers.deviceByKey(fresh.key), undefined);
    }
    for (const forUser of [PEOPLE[2], user(STAN, 'per_max')]) { // the person goes by their record, whatever number the row gives them
      const pc = at(STAN);
      assert.equal(await pc.hello(max, forUser, kind), true);
      assert.equal(pc.numbers.user(pc.numbers.deviceByKey(fresh.key)!.user)?.ref, 'per_max');
    }
  });

  test(`a ${kind}'s row for a CEO is taken at their PC when their own PC signed it, not when the other CEO's did`, async () => {
    const pc = at(STAN);
    assert.equal(await pc.hello(lena, PEOPLE[0], kind), false);
    assert.equal(await pc.hello(stan, PEOPLE[0], kind), true, 'the row refused before is no obstacle');
    assert.equal(pc.numbers.deviceByKey(fresh.key)?.user, STAN);
    const other = at(LENA);
    assert.equal(await other.hello(stan, PEOPLE[0], kind), true, 'a CEO\'s new device links to the second CEO\'s PC');
    assert.equal(other.numbers.deviceByKey(fresh.key)?.user, STAN);
  });
}

// The row of `fresh` says it was added at 500; a signed row lives on with the device it names, also after that was taken out.
for (const [kind, out, taken] of [['pc', 600, false], ['pc', 400, false], ['phone', 600, false], ['phone', 500, false], ['phone', 400, true]] as const) {
  test(`a ${kind} taken out ${out < 500 ? 'before' : out > 500 ? 'after' : 'as'} it was added: its old row ${taken ? 'still admits it, it was paired again since' : 'does not bring it back'}`, async () => {
    const pc = at(STAN);
    pc.takenOut(out);
    assert.equal(await pc.hello(stan, PEOPLE[0], kind), taken);
    assert.equal(pc.numbers.deviceByKey(fresh.key) !== undefined, taken);
  });
}

test('a new person in a row a member\'s PC signed is a member; a CEO\'s PC may bring a CEO', async () => {
  const pc = at(STAN);
  assert.equal(await pc.hello(max, user(NEW, 'per_new', 'ceo')), true);
  assert.equal(pc.numbers.userOf('per_new')?.role, 'member');
  const other = at(STAN);
  assert.equal(await other.hello(lena, user(NEW, 'per_new', 'ceo')), true);
  assert.equal(other.numbers.userOf('per_new')?.role, 'ceo');
});
