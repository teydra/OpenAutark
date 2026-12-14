// Migration 127 (one company, 02.12.2026): a browser that signs in with a token but lived in the tokens table only becomes
// a row of the devices list, numbered as its person's device (or the owner's, for an owner's token); a phone paired for a
// person before P8, whose person was in its token only, carries that person and is their device (P4 had numbered it the
// owner's, so P8 gave it the owner's scope); a revoked token makes nothing; `users.facts` is there; the vectors of
// "another company" go. A person's devices are their rows – one list.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { numberMissing } from '../../../src/runtime/numbers/index.ts';
import { PersonTokens } from '../../../src/runtime/people/tokens.ts';
import { phoneScope } from '../../../src/runtime/devices/phones/scope.ts';

const T = Date.UTC(2026, 10, 1);

test('migration 127: token-only browsers and person phones from before join the devices list as their person\'s', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 125 });
  db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES ('human', '', 'active', '{}', ?, ?), ('per_anna0001', 'Anna', 'active', '{}', ?, ?)`, [T, T, T + 1, T + 1]);
  db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, status, self, allow) VALUES ('dev_self', 'Desk', 'pc', 'home', 'fp_self', 'key_self', 'online', 1, '{}')`);
  db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, status, self, paired_at, allow) VALUES ('dev_annaphone', 'Anna Pixel', 'phone', 'client', 'fp_phone', 'key_phone', 'offline', 0, ?, '{}')`, [T + 10]);
  const token = (id: string, device: string, kind: string, scope: string, revoked: number | null = null) =>
    db.run(`INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [id, device, kind, `h_${id}`, scope, `${device} name`, T + 20, revoked]);
  token('tok_1', 'dev_annaphone', 'person', '{"personId":"per_anna0001"}');
  token('tok_2', 'dev_annabrowser', 'person', '{"personId":"per_anna0001"}');
  token('tok_3', 'dev_ownbrowser', 'device', '["todo","chat"]');
  token('tok_4', 'dev_gone', 'person', '{"personId":"per_anna0001"}', T + 30);
  db.run(`INSERT INTO sync_seen (device, src, c) VALUES (-2, '1.2', 5), (1, '1.1', 3)`);
  numberMissing(db, T + 40); // the start before this release numbered what it found
  assert.deepEqual({ ...db.get<Record<string, unknown>>('SELECT n, user_n FROM devices WHERE id = ?', ['dev_annaphone']) }, { n: 2, user_n: 1 }, 'before: Anna\'s phone numbered as the owner\'s');

  migrate(db, { until: 127 });
  assert.deepEqual(db.all('SELECT device FROM sync_seen ORDER BY device').map((r) => ({ ...r })), [{ device: 1 }], 'no vector of "another company" stays');
  migrate(db); // the old vectors' table goes with 142
  const anna = db.get<{ n: number }>(`SELECT n FROM users WHERE ref = 'per_anna0001'`)!.n;
  const row = (id: string) => db.get<{ kind: string; n: number | null; user_n: number | null; allow: string }>('SELECT kind, n, user_n, allow FROM devices WHERE id = ?', [id]);
  assert.deepEqual({ ...row('dev_annaphone') }, { kind: 'phone', n: 2, user_n: anna, allow: '{"personId":"per_anna0001"}' }, 'Anna\'s phone is hers – her row says so');
  assert.deepEqual({ ...row('dev_annabrowser') }, { kind: 'browser', n: 3, user_n: anna, allow: '{"personId":"per_anna0001"}' }, 'her browser is a numbered device of hers');
  assert.deepEqual({ ...row('dev_ownbrowser') }, { kind: 'browser', n: 4, user_n: 1, allow: '{}' }, 'an owner\'s browser token: the owner\'s device');
  assert.equal(row('dev_gone'), undefined, 'a revoked token makes nothing');
  assert.deepEqual(new PersonTokens(db, { now: () => T }).devices('per_anna0001').map((device) => device.id), ['dev_annaphone', 'dev_annabrowser'], 'a person\'s devices are their rows');
  assert.ok(db.all<{ name: string }>('PRAGMA table_info(users)').some((column) => column.name === 'facts'));
  assert.equal(phoneScope({ db, numbers: () => undefined }, 'dev_annaphone')?.kind, 'person', 'without numbers the row names the person – never the owner\'s scope');
});

test('a browser issued a person token now is a numbered device of that person from its birth', () => {
  const db = new Db(':memory:');
  migrate(db);
  db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES ('per_bo000001', 'Bo', 'active', '{}', ?, ?)`, [T, T]);
  db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, status, self, allow) VALUES ('dev_self', 'Desk', 'pc', 'home', 'fp_self', 'key_self', 'online', 1, '{}')`);
  numberMissing(db, T);
  const tokens = new PersonTokens(db, { now: () => T + 5 });
  const issued = tokens.issue('per_bo000001', 'Bo\'s laptop');
  const bo = db.get<{ n: number }>(`SELECT n FROM users WHERE ref = 'per_bo000001'`)!.n;
  assert.deepEqual({ ...db.get<Record<string, unknown>>('SELECT kind, user_n, json_extract(allow, \'$.personId\') AS person FROM devices WHERE id = ?', [issued.deviceId]) }, { kind: 'browser', user_n: bo, person: 'per_bo000001' });
  assert.deepEqual(tokens.devices('per_bo000001').map((device) => device.name), ['Bo\'s laptop']);
  assert.equal(tokens.revokeDevice('per_bo000001', issued.deviceId), 2, 'its token and its row end together');
  assert.deepEqual(tokens.devices('per_bo000001'), []);
});
