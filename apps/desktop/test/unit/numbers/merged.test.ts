// Which entry a device's key leads to now (2.1.163, 22.12.2026; numbers/merged.ts): one that was merged away to the entry that
// stayed – never to another person's device, to another phone, or in a circle. The same on two PCs: company/one-entry.test.ts.
// Owns: these assertions.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { MARKS_NS } from '../../../src/runtime/numbers/merged.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { SEED, T, clock, company } from './rig.ts';

/** Devices 11, 12, … of the company, `gone` ones removed; `into` and `mark` as the device marks keep them. */
function list(...rows: Array<{ user?: number; gone?: boolean; into?: number; mark?: string }>) {
  const db = company(SEED);
  const kv = new KvRepo(db);
  rows.forEach(({ user = 1, gone, into, mark }, i) => {
    const n = 11 + i;
    db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, n, user_n, added_at, revoked_at) VALUES (?, 'Pixel', 'phone', 'client', ?, ?, ?, ?, ?, ?)`, [`dev_${n}`, `fp_${n}`, `key_${n}`, n, user, T, gone ? T + n : null]);
    if (into || mark) kv.set(MARKS_NS, `key_${n}`, { ...(mark ? { mark } : {}), ...(into ? { into: `key_${into}` } : {}) }, T);
  });
  const numbers = createNumbers({ db, clock, ownerName: () => 'Noah' });
  return { now: (n: number) => numbers.deviceNow(`key_${n}`)?.n, numbers };
}

test('a merged entry leads to the one that stayed, over several merges too, by key and by row id', () => {
  const { now, numbers } = list({ gone: true, into: 12 }, { gone: true, into: 13 }, {});
  assert.deepEqual([now(11), now(12), now(13)], [13, 13, 13]);
  assert.equal(numbers.deviceNow('dev_11')?.n, 13);
  assert.equal(numbers.deviceByKey('key_11')?.n, 11, 'whether a key may come in is asked of its own entry');
  assert.ok(numbers.deviceByKey('key_11')?.removedAt);
  assert.equal(numbers.deviceNow('key_none'), undefined);
  assert.equal(numbers.deviceNow(''), undefined);
});

test('a device taken out keeps its number, also at the end of a merge', () => {
  assert.equal(list({ gone: true }).now(11), 11);
  assert.equal(list({ gone: true, into: 12 }, { gone: true }).now(11), 12);
  assert.equal(list({ into: 12 }, {}).now(11), 11, 'a live entry stands for itself');
  assert.equal(list({ gone: true, into: 40 }).now(11), 11, 'the other entry is not known here');
});

test('never another person\'s device, another phone, or a circle', () => {
  assert.equal(list({ gone: true, into: 12 }, { user: 5 }).now(11), 11);
  assert.equal(list({ gone: true, into: 12, mark: 'M' }, { mark: 'N' }).now(11), 11, 'replaced by a new phone');
  assert.equal(list({ gone: true, into: 12, mark: 'M' }, { mark: 'M' }).now(11), 12);
  assert.equal(list({ gone: true, into: 12 }, { gone: true, into: 11 }).now(11), 11);
});
