// Migration 153 (2.1.121): the table of the synced folders comes back. Every way a database can arrive there: new, from the
// published 0.3.75 (fixture: its own migration chain, via sqlite_master), and from a build in which synced folders worked.
// Owns: these checks. Never: how a folder goes on without its rows (devices/folders-losses, folders-again).

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { Db } from '../../../src/runtime/db/database.ts';
import { SCHEMA_VERSION, migrate } from '../../../src/runtime/db/migrate.ts';
import { listQuarantine } from '../../../src/runtime/db/quarantine.ts';
import { listUpgradeBackups, openDatabase, storedSchema, upgradePending } from '../../../src/runtime/db/upgrade.ts';
import { FolderStore } from '../../../src/runtime/devices/folders/store.ts';

const T = 1_797_900_000_000;
const TABLES = 'SELECT name, type, tbl_name, sql FROM sqlite_master ORDER BY type, name';
const RELEASED = readFileSync(new URL('../../fixtures/schema-0.3.75.sql', import.meta.url), 'utf8');
const ROW = { sha: 'a'.repeat(64), size: 3, at: T, vv: { mira0001: 1 } };

function dataDir(t: TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-folder-files-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}
const chat = (db: Db): void => db.exec(`
  INSERT INTO spaces (id, name, kind, created_at) VALUES ('sp_garden', 'Garden', 'project', ${T});
  INSERT INTO conversations (id, title, created_by, created_at, updated_at, space_id) VALUES ('ch_garden', 'Garden chat', 'human', ${T}, ${T}, 'sp_garden');
  INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at) VALUES ('msg_garden', 'ch_garden', 1, 'human', 'human', 'Plant the sage.', ${T});
`);
/** The folder records write and read, as the app uses them. */
function works(db: Db): void {
  const store = new FolderStore(db, () => T);
  store.changed = () => {};
  store.setRow('f1', 'm1', 'plan.md', ROW);
  assert.deepEqual(store.row('f1', 'm1', 'plan.md'), ROW);
}

test('a 0.3.75 profile updates step by step: its work stays, one copy is made, nothing is set aside, and folders work', (t) => {
  const dir = dataDir(t);
  const file = path.join(dir, 'workforce.db');
  const old = new Db(file);
  old.exec(RELEASED);
  chat(old);
  old.close();
  assert.equal(upgradePending(file), true);
  const options = { file, dataDir: dir, version: '0.3.76', freeBytes: () => Infinity };
  const db = openDatabase(options);
  try {
    assert.equal(storedSchema(db), SCHEMA_VERSION);
    assert.deepEqual([db.all('PRAGMA integrity_check').length, db.all('PRAGMA foreign_key_check')], [1, []]);
    assert.equal(db.get<{ body: string }>("SELECT body FROM messages WHERE id = 'msg_garden'")?.body, 'Plant the sage.');
    works(db);
  } finally { db.close(); }
  assert.deepEqual([listUpgradeBackups(dir).map((copy) => copy.id), listQuarantine(dir)], [['0.3.76-s151'], []]);
  const again = openDatabase(options);
  try { assert.deepEqual(new FolderStore(again, () => T).row('f1', 'm1', 'plan.md'), ROW, 'the next start keeps what was written'); } finally { again.close(); }
});
