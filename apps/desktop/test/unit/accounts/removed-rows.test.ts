// The person's Remove of a plan by its id (accounts/removed-rows.ts): how often it stands against the plan coming back.
// Owns: these assertions only. Never: a real account, login or network.

import assert from 'node:assert/strict';
import test from 'node:test';
import { holdsAgain, RemovedRows } from '../../../src/runtime/accounts/removed-rows.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';

test('a second Remove stands as often as the first, also when the clock was set back in between', (t) => {
  const db = new Db(':memory:');
  t.after(() => db.close());
  migrate(db);
  let now = 1_800_000_000_000;
  const rows = new RemovedRows(db, () => now);
  const stands = () => { let times = 0; while (times < 100 && holdsAgain(db, 'acc_a', now)) times++; return times; };

  rows.clicked({ id: 'acc_a', at: now });
  const first = stands();
  assert.ok(first > 0 && first < 100, 'it stands, but not for ever');

  now -= 3_600_000; // the plan was added again since, and this PC's clock went back an hour
  rows.clicked({ id: 'acc_a', at: now });
  assert.equal(stands(), first);

  rows.say({ id: 'acc_a', at: now }); // heard again as of an older time: nothing new
  assert.equal(stands(), 0);
});
