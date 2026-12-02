import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Db } from '../../../src/runtime/db/database.ts';
import { BASELINE, MIN_UPGRADE_SCHEMA, SCHEMA_VERSION, migrate } from '../../../src/runtime/db/migrate.ts';
import { listUpgradeBackups, openDatabase, storedSchema, upgradeBackupFile, upgradePending } from '../../../src/runtime/db/upgrade.ts';
import { seat } from '../../../src/runtime/company/index.ts';

const fixture = readFileSync(new URL('../../fixtures/schema-0.3.9.sql', import.meta.url), 'utf8');
const T = 1_795_000_000_000;
const TABLES = 'SELECT name, type, tbl_name, sql FROM sqlite_master ORDER BY type, name';

test('the v0.3.9 incremental path arrives at the same schema 113 as a fresh baseline', () => {
  const old = new Db(':memory:');
  const fresh = new Db(':memory:');
  try {
    old.exec(fixture);
    assert.equal(storedSchema(old), MIN_UPGRADE_SCHEMA);
    migrate(old, { until: BASELINE });
    migrate(fresh, { until: BASELINE });
    assert.equal(storedSchema(old), BASELINE);
    assert.deepEqual(old.all(TABLES), fresh.all(TABLES));
  } finally { old.close(); fresh.close(); }
});

for (const at of [103, 109, 110]) {
  test(`one open from schema ${at} backs up the record and keeps the existing work and paired PC identity`, (t) => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'autark-legacy-'));
    t.after(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
    const file = path.join(dataDir, 'workforce.db');
    const memory = path.join(dataDir, 'memory', 'seed.md');
    const source = path.join(dataDir, 'workspace', 'garden', 'plot.txt');
    const assets: ReadonlyArray<readonly [string, Buffer]> = [
      [memory, Buffer.from('# Garden memory\nMira chose sage.\n')],
      [source, Buffer.from('Existing project file.\r\n')],
    ];
    for (const [asset, bytes] of assets) {
      mkdirSync(path.dirname(asset), { recursive: true });
      writeFileSync(asset, bytes);
    }
    const identity = '{"id":"dev_laptop","fingerprint":"synthetic-fingerprint","cipher":"fake-ciphertext"}';
    const old = new Db(file);
    try {
      old.exec(fixture);
      assert.equal(storedSchema(old), 103, 'fixture is a released schema, not a relabelled baseline');
      old.exec(`
        INSERT INTO spaces (id, name, kind, created_at) VALUES ('sp_garden', 'Garden', 'project', ${T});
        INSERT INTO conversations (id, title, created_by, created_at, updated_at, space_id)
          VALUES ('ch_garden', 'Garden chat', 'human', ${T}, ${T}, 'sp_garden');
        INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at)
          VALUES ('msg_garden', 'ch_garden', 1, 'human', 'human', 'Plant the sage.', ${T});
        INSERT INTO tasks (id, conversation_id, title, notes, assignee_kind, created_by, created_at, updated_at)
          VALUES ('task_garden', 'ch_garden', 'Garden work', 'Keep the old notes.', 'human', 'human', ${T}, ${T});
        INSERT INTO tasks (id, parent_id, title, assignee_kind, due_at, estimate_min, created_by, created_at, updated_at)
          VALUES ('task_sage', 'task_garden', 'Plant sage', 'human', ${T + 3600000}, 15, 'human', ${T}, ${T});
        INSERT INTO tasks_fts (rowid, task_id, text)
          SELECT rowid, id, 'Plant sage' FROM tasks WHERE id = 'task_sage';
        INSERT INTO devices (id, name, kind, role, fingerprint, public_key, self, allow)
          VALUES ('dev_laptop', 'Mira’s PC', 'pc', 'owner', 'synthetic-fingerprint', 'synthetic-key', 1, '{}'),
                 ('dev_employer', 'Garden office', 'pc', 'owner', 'synthetic-employer', 'synthetic-office-key', 0, '{"joinedAs":"employee"}');
      `);
      old.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('device', 'identity', ?, ?)", [identity, T]);
      if (at > 103) migrate(old, { until: at });
      assert.equal(storedSchema(old), at);
      assert.deepEqual(old.all('PRAGMA foreign_key_check'), []);
    } finally { old.close(); }
    assert.equal(upgradePending(file), true);
    const options = { file, dataDir, version: 'test-direct', freeBytes: () => Infinity };
    const db = openDatabase(options);
    try {
      assert.equal(storedSchema(db), SCHEMA_VERSION);
      assert.deepEqual(db.all('PRAGMA foreign_key_check'), []);
      assert.equal(db.get<{ title: string }>("SELECT title FROM conversations WHERE id = 'ch_garden'")?.title, 'Garden chat');
      assert.equal(db.get<{ body: string }>("SELECT body FROM messages WHERE id = 'msg_garden' AND conversation_id = 'ch_garden'")?.body, 'Plant the sage.');
      assert.deepEqual({ ...db.get<Record<string, unknown>>("SELECT kind, notes, source, space_id FROM tasks WHERE id = 'task_garden'") },
        { kind: 'quest', notes: 'Keep the old notes.', source: 'chat:ch_garden', space_id: 'sp_garden' });
      assert.deepEqual({ ...db.get<Record<string, unknown>>("SELECT parent_id, at, minutes FROM tasks WHERE id = 'task_sage'") },
        { parent_id: 'task_garden', at: T + 3600000, minutes: 15 });
      assert.equal(db.get<{ task_id: string }>("SELECT task_id FROM tasks_fts WHERE tasks_fts MATCH 'sage'")?.task_id, 'task_sage');
      assert.equal(db.get<{ value: string }>("SELECT value FROM kv WHERE ns = 'device' AND key = 'identity'")?.value, identity);
      assert.equal(db.get<{ fingerprint: string }>("SELECT fingerprint FROM devices WHERE id = 'dev_laptop' AND self = 1")?.fingerprint, 'synthetic-fingerprint');
      assert.equal(seat(db), true, 'the existing employer link is still recognized by company sync');
      for (const [asset, bytes] of assets) assert.deepEqual(readFileSync(asset), bytes);
    } finally { db.close(); }
    assert.equal(upgradePending(file), false);
    const copies = listUpgradeBackups(dataDir);
    assert.equal(copies.length, 1);
    assert.equal(copies[0].schema, at);
    assert.equal(typeof copies[0].migratedAt, 'number');
    const backup = new DatabaseSync(upgradeBackupFile(dataDir, copies[0].id)!, { readOnly: true });
    try {
      assert.equal(backup.prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value, String(at));
      assert.equal(backup.prepare("SELECT body FROM messages WHERE id = 'msg_garden'").get()?.body, 'Plant the sage.');
    } finally { backup.close(); }

    const reopened = openDatabase(options);
    try {
      assert.equal(storedSchema(reopened), SCHEMA_VERSION);
      assert.equal(reopened.get<{ n: number }>('SELECT count(*) AS n FROM tasks')?.n, 2);
    } finally { reopened.close(); }
    assert.deepEqual(listUpgradeBackups(dataDir), copies);
  });
}
