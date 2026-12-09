import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Db } from '../../../src/runtime/db/database.ts';
import { BASELINE, MIN_UPGRADE_SCHEMA, SCHEMA_VERSION, migrate } from '../../../src/runtime/db/migrate.ts';
import { listUpgradeBackups, openDatabase, storedSchema, upgradeBackupFile, upgradePending } from '../../../src/runtime/db/upgrade.ts';
import { isSeat } from '../../../src/runtime/devices/sync/home.ts';

const schemaSql = (release: string) => readFileSync(new URL(`../../fixtures/schema-${release}.sql`, import.meta.url), 'utf8');
const first = schemaSql('0.3.3'); // schema 91, the oldest released data
const fixture = schemaSql('0.3.9'); // schema 103
const T = 1_795_000_000_000;
const TABLES = 'SELECT name, type, tbl_name, sql FROM sqlite_master ORDER BY type, name';

test('the path from 0.3.3 passes the released 0.3.9 schema and arrives at the same schema 113 as a fresh baseline', () => {
  const old = new Db(':memory:');
  const released = new Db(':memory:');
  const fresh = new Db(':memory:');
  try {
    old.exec(first);
    assert.equal(storedSchema(old), MIN_UPGRADE_SCHEMA);
    released.exec(fixture);
    migrate(old, { until: 103 });
    assert.deepEqual(old.all(TABLES), released.all(TABLES));
    migrate(old, { until: BASELINE });
    migrate(fresh, { until: BASELINE });
    assert.equal(storedSchema(old), BASELINE);
    assert.deepEqual(old.all(TABLES), fresh.all(TABLES));
  } finally { old.close(); released.close(); fresh.close(); }
});

test('task rows of 0.3.3 data arrive in the four states, with what they wait for', () => {
  const db = new Db(':memory:');
  try {
    db.exec(first);
    const add = (id: string, status: string, assignee: string, wait?: object) => db.run(
      'INSERT INTO tasks (id, title, status, assignee_kind, waiting_on, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, id, status, assignee, wait ? JSON.stringify(wait) : null, 'human', T, T]);
    add('working', 'working', 'agent');
    add('asks', 'needs_you', 'agent', { kind: 'human', reason: 'Which colour?', since: T - 5 });
    add('mine', 'needs_you', 'human');
    add('blocked', 'blocked', 'agent', { kind: 'task', id: 'working', reason: 'After the digging' });
    add('answer', 'waiting', 'agent', { kind: 'agent', id: 'ag_mira', reason: 'Mira looks' });
    add('paused', 'open', 'agent', { kind: 'human', reason: 'Paused by you' });
    add('cancelled', 'cancelled', 'agent');
    add('done', 'done', 'agent');
    migrate(db);
    const rows = db.all<{ id: string; status: string; waiting_on: string | null }>('SELECT id, status, waiting_on FROM tasks');
    assert.deepEqual(Object.fromEntries(rows.map((row) => [row.id, [row.status, row.waiting_on && JSON.parse(row.waiting_on)]])), {
      working: ['open', null],
      asks: ['waiting', { on: 'who', who: 'human', why: 'Which colour?', since: T - 5 }],
      mine: ['open', null],
      blocked: ['waiting', { on: 'task', ids: ['working'], why: 'After the digging', since: T }],
      answer: ['waiting', { on: 'who', who: 'ag_mira', why: 'Mira looks', since: T }],
      paused: ['waiting', { on: 'paused', who: 'human', why: 'Paused', since: T }], // 118 turns the old words into a pause
      cancelled: ['dropped', null],
      done: ['done', null],
    });
  } finally { db.close(); }
});

for (const at of [91, 102, 103, 109, 110]) {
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
      old.exec(at < 103 ? first : fixture);
      assert.equal(storedSchema(old), at < 103 ? 91 : 103, 'fixture is a released schema, not a relabelled baseline');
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
      if (at > storedSchema(old)) migrate(old, { until: at });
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
      assert.equal(isSeat(db, 'ever'), true, 'the existing employer link is still recognized by company sync');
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
