// Rebuild A step 0: scope tags for calendar rows; never visibility or authorization.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPANY, userScope } from '../../../src/shared/model/scope.ts';
import { scopeOf } from '../../../src/runtime/scope.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';

test('calendar scope follows its stored owner, including the local human on a member PC', (t) => {
  const db = new Db(':memory:');
  t.after(() => db.close());
  migrate(db);
  const owner = giveUser(db, 'human', 'human', 1);
  const person = 'per_abcdefgh';
  const user = giveUser(db, person, 'human', 1);
  giveUser(db, 'ag_abcdefgh', 'ai', 1);
  db.run("INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_abcdefgh', 'Agent', '', 'human', 0, 0)");
  db.run("INSERT INTO calendar_sources (id, owner_id, kind, label, created_at) VALUES ('src', 'room:test', 'ics', 'Test', 0)");
  const calendar = (ownerId: string) => scopeOf(db, { kind: 'calendar', ownerId });
  assert.equal(calendar('human'), undefined);
  assert.equal(calendar('ag_unknown00'), undefined);
  assert.equal(calendar('room:unknown'), undefined);
  assert.equal(calendar('room:'), undefined);
  assert.equal(calendar(person), userScope(user));
  assert.equal(calendar('ag_abcdefgh'), COMPANY);
  assert.equal(calendar('room:test'), COMPANY);
  assert.equal(calendar('per_number00'), undefined);
  assert.equal(calendar('unrecognized'), undefined);
  db.run("INSERT INTO devices (id, name, kind, role, fingerprint, self, n, user_n) VALUES ('dev_member', 'Member PC', 'pc', 'home', 'fp_member', 1, 1, ?)", [user]);
  assert.equal(calendar('human'), userScope(user));
  assert.equal(calendar('owner'), userScope(owner));
});
