// The committed cases of a device that shows rows with its first knock (test/link-vectors/row-v1.json) are what the code gives today,
// and the new rule never takes a row that admitByRow, which decides for such rows today, would not take.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admitByRow, admitRows } from '../../../src/runtime/company/trust.ts';
import type { SignedRow } from '../../../src/shared/company/index.ts';
import { readCompanyRows, readFriendRows, readOwnRows, type CompanyList } from '../../../src/shared/link/find/row.ts';
import { ROW_VECTORS, signRow } from '../../link-vectors/row.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { World } from '../company/rig.ts';
import { silentLog } from '../devices/fakes.ts';
import { key, listOf, verify, type Key } from '../person/people.ts';
import { oneBitOff } from './helpers.ts';

const file = JSON.parse(ROW_VECTORS.committed());
type Shown = { why: string; key: string; rows: SignedRow[]; no?: string };

test('the committed file is what the code gives today, to the letter', async () => {
  assert.equal(await ROW_VECTORS.text(), ROW_VECTORS.committed(), 'run node test/link-vectors/row.ts and look at what changed');
});

test('each reason for a no stands in the file', () => {
  const reasons = (cases: Shown[]): string[] => [...new Set(cases.flatMap(({ no }) => no ?? []))].sort();
  assert.deepEqual(reasons(file.company.cases), ['key', 'kind', 'known', 'out', 'person', 'role', 'rows', 'self', 'signer']);
  assert.deepEqual(reasons(file.own.cases), ['known', 'list', 'rows']);
  assert.deepEqual(reasons(file.friend.cases), ['list', 'note', 'rows']);
});

test('one changed bit in a key or signature, and the rows are not taken', async () => {
  const { company, own, friend } = file;
  const free: string[] = [];
  let changed = 0;
  for (const [name, cases, read] of [
    ['company', company.cases, (rows: unknown[], by: string) => readCompanyRows(rows, by, company.list)],
    ['own', own.cases, (rows: unknown[], by: string) => readOwnRows(rows, by, listOf(own.held), verify)],
    ['friend', friend.cases, (rows: unknown[], by: string) => readFriendRows(rows, by, listOf(friend.held), verify)],
  ] as [string, Shown[], (rows: unknown[], by: string) => Promise<object> | object][]) {
    for (const { why, key: knocks, rows, no } of cases) {
      if (no) continue;
      assert.ok(!('no' in await read(rows, knocks)), why);
      for (const { where, value } of oneBitOff(rows as unknown[])) {
        changed++;
        if (!('no' in await read(value, knocks))) free.push(`${name}: ${why}: ${where.replace(/ byte .*/, '')}`);
      }
    }
  }
  assert.ok(changed > 1000, `${changed} changes`);
  assert.deepEqual([...new Set(free)], []);
});

const keys = new Map<string, Key>(file.keys.map((one: { name: string; pub: string }) => [one.pub, key(one.name)]));
/** A PC that holds the list of the file, and rows of the file as that PC gets them. */
async function reader() {
  const list: CompanyList = file.company.list;
  const on = await new World({ realNumbers: true }).add('Reader', 'http://10.0.0.1:47812');
  const own = on.numbers.users().find((user) => user.n === list.me)!;
  on.numbers.take({
    users: list.users.filter(({ n }) => n !== list.me).map((user) => ({ ...user, name: user.ref, addedAt: 1 })),
    devices: list.devices.map((device, at) => ({ n: 10 + at, user: device.user, kind: 'pc' as const, name: device.ref, key: device.key, ref: device.ref, commOnly: false, addedAt: 1, ...(device.removed || list.out.includes(device.key) ? { removedAt: 2 } : {}) })),
  });
  new KvRepo(on.db).set('company', 'removals', list.out.map((key) => ({ key, at: 2 })), 2);
  // The reader of the file is the only user of this world: the same person under its own id, so its rows are signed again.
  const seen = (row: SignedRow): SignedRow => {
    const { by, sig: _sig, ...body } = row;
    return body.user?.ref === 'person_boss' ? signRow(keys.get(by)!, { ...body, user: { ...body.user, ref: own.ref! } }) : row;
  };
  return { on, seen, deps: { db: on.db, numbers: on.numbers, log: silentLog } };
}

test('what is taken here, admitByRow takes too', async () => {
  let taken = 0;
  for (const { why, rows, no, key: knocks } of file.company.cases as Shown[]) {
    if (rows.length !== 1 || no) continue;
    const { deps, seen } = await reader();
    taken++;
    assert.ok(await admitByRow(deps, [seen(rows[0]!)], knocks, rows[0]!.device.ref!, 'phone'), why);
  }
  assert.ok(taken >= 7, `${taken} cases compared`);
});

test('at the door of a PC: every case of the file is taken or not as it says', async () => {
  let chains = 0;
  for (const { why, rows, no, key: knocks } of file.company.cases as Shown[]) {
    const { on, deps, seen } = await reader();
    const live = (): (string | undefined)[] => on.numbers.devices().map((one) => one.key), before = live();
    // A row that is not whole stays as it stands in the file
    const shown = rows.map((row) => (no === 'rows' || no === 'key' ? row : seen(row)));
    assert.equal(await admitRows(deps, shown, knocks), !no, why);
    if (rows.length > 1 && !no) chains++;
    const came = live().filter((one) => !before.includes(one));
    if (no) assert.deepEqual(came, [], why);
    else assert.ok(came.includes(knocks) && came.every((one) => rows.some((row) => row.device.key === one)), why);
  }
  assert.ok(chains > 0);
});
