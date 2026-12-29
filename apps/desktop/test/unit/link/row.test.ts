// The committed cases of a device that shows rows with its first knock (test/link-vectors/row-v1.json) are what the code gives today,
// and the new rule never takes a row that admitByRow, which decides for such rows today, would not take.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admitByRow } from '../../../src/runtime/company/trust.ts';
import type { SignedRow } from '../../../src/shared/company/index.ts';
import { readCompanyRows, readFriendRows, readOwnRows, type CompanyList } from '../../../src/shared/link/find/row.ts';
import { ROW_VECTORS, signRow } from '../../link-vectors/row.ts';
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

test('what is taken here, admitByRow takes too', async () => {
  const list: CompanyList = file.company.list;
  const keys = new Map<string, Key>(file.keys.map((one: { name: string; pub: string }) => [one.pub, key(one.name)]));
  let taken = 0;
  for (const { why, rows, no, key: knocks } of file.company.cases as Shown[]) {
    if (rows.length !== 1) continue;
    const world = new World({ realNumbers: true });
    const on = await world.add('Reader', 'http://10.0.0.1:47812');
    const own = on.numbers.users().find((user) => user.n === list.me)!;
    on.numbers.take({
      users: list.users.filter(({ n }) => n !== list.me).map((user) => ({ ...user, name: user.ref, addedAt: 1 })),
      devices: list.devices.map((device, at) => ({ n: 10 + at, user: device.user, kind: 'pc' as const, name: device.ref, key: device.key, ref: device.ref, commOnly: false, addedAt: 1, ...(device.removed ? { removedAt: 2 } : {}) })),
    });
    // The reader of the file is the only user of this world: the same person under its own id, so its rows are signed again.
    const [row] = rows as [SignedRow];
    const { by, sig: _sig, ...body } = row;
    const again = body.user?.ref === `person_boss` ? signRow(keys.get(by)!, { ...body, user: { ...body.user, ref: own.ref! } }) : row;
    const admitted = admitByRow({ db: on.db, numbers: on.numbers, log: silentLog }, [again], knocks, row.device.ref!, 'phone');
    if (!no) { taken++; assert.ok(await admitted, why); }
  }
  assert.ok(taken >= 7, `${taken} cases compared`);
});
