// The signature for Full Autark never travels in a backup (portability/machine-bound.ts): an import forgets it, a restore
// keeps what this PC had.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { carryOver, forgetBound } from '../../../src/runtime/portability/machine-bound.ts';
import { tempDir } from '../store/helpers.ts';

const DEVICES = 'id TEXT PRIMARY KEY, name, kind, role, fingerprint, public_key, addresses, caps, status, self, paired_at, last_seen_at, revoked_at';

function database(file: string, signed?: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE kv (ns TEXT NOT NULL, key TEXT NOT NULL, value TEXT, updated_at INTEGER, PRIMARY KEY (ns, key));
    CREATE TABLE devices (${DEVICES}); CREATE TABLE agents (id, device_id); CREATE TABLE accounts (id, device_id);
    CREATE TABLE secrets (id, cipher); CREATE TABLE push_subscriptions (endpoint)`);
  if (signed) db.prepare("INSERT INTO kv VALUES ('full_autark', 'signed', ?, 1)").run(signed);
  return db;
}
const signedIn = (db: DatabaseSync) => db.prepare("SELECT value FROM kv WHERE ns = 'full_autark'").all().map((row) => row.value);

const words = (db: DatabaseSync) => db.prepare("SELECT value FROM kv WHERE ns LIKE 'plan-pc%' ORDER BY ns").all().map((row) => row.value);
const say = (db: DatabaseSync, value: string) => { for (const ns of ['plan-pc', 'plan-pc.asked', 'plan-pc.heard']) db.prepare('INSERT INTO kv VALUES (?, ?, ?, 1)').run(ns, 'key-desk', value); };

test('the word for another PC\'s plans stays with the PC it was said at: gone from an import, this PC\'s own after a restore', () => {
  const temp = tempDir('wf-plan-word-');
  const restored = database(':memory:');
  const imported = database(':memory:');
  try {
    say(imported, 'backup');
    forgetBound(imported);
    assert.deepEqual(words(imported), []);
    const file = path.join(temp.dir, 'here.db');
    const here = database(file);
    say(here, 'here');
    here.close();
    say(restored, 'backup');
    carryOver(restored, file);
    assert.deepEqual(words(restored), ['here', 'here', 'here']);
  } finally { restored.close(); imported.close(); temp.cleanup(); }
});

test('an imported company starts without the signature', () => {
  const db = database(':memory:', 'backup');
  try { forgetBound(db); assert.deepEqual(signedIn(db), []); } finally { db.close(); }
});

test('a restore takes this PC\'s state, never the backup\'s', () => {
  const temp = tempDir('wf-full-restore-');
  try {
    for (const [name, here, after] of [['off.db', undefined, []], ['on.db', 'here', ['here']]] as const) {
      const file = path.join(temp.dir, name);
      database(file, here).close();
      const restored = database(':memory:', 'backup');
      try { carryOver(restored, file); assert.deepEqual(signedIn(restored), after); } finally { restored.close(); }
    }
  } finally { temp.cleanup(); }
});
