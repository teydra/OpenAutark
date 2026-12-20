// Data of released versions (fixtures: empty schemas from each release's own migration chain, via sqlite_master).
// 7-2.7: a 0.3.20 profile (schema 114) updates step by step to this schema – its work, chats, search, paired PC
// identity and files kept, one pre-update copy, nothing set aside – and gets the 'new company or cleanup' task.
// 5B11: the chain below the baseline is gone; 0.3.20 data has the very schema today's baseline plus step 114 builds,
// and data of 0.3.3 / 0.3.9 is carried table by table with its file kept whole in quarantine (D2), never refused.
// Owns: these checks. Never: the single steps above 114 (their own tests).

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Db } from '../../../src/runtime/db/database.ts';
import { MIN_UPGRADE_SCHEMA, SCHEMA_VERSION, migrate } from '../../../src/runtime/db/migrate.ts';
import { listUpgradeBackups, openDatabase, storedSchema, upgradeBackupFile, upgradePending } from '../../../src/runtime/db/upgrade.ts';
import { listQuarantine } from '../../../src/runtime/db/quarantine.ts';
import { giveCleanupTask, type Services } from '../../../src/runtime/db/quarantine-task.ts';
import { isSeat } from '../../../src/runtime/devices/sync/home.ts';

const schemaSql = (release: string) => readFileSync(new URL(`../../fixtures/schema-${release}.sql`, import.meta.url), 'utf8');
const T = 1_795_000_000_000;
const TABLES = 'SELECT name, type, tbl_name, sql FROM sqlite_master ORDER BY type, name';
const IDENTITY = '{"id":"dev_laptop","fingerprint":"synthetic-fingerprint","cipher":"fake-ciphertext"}';

function tempData(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/** A profile as the release left it: its schema, a project with a chat, a quest with a to-do, a paired PC and files. */
function profile(dataDir: string, release: string): { file: string; assets: Array<[string, Buffer]> } {
  const assets: Array<[string, Buffer]> = [
    [path.join(dataDir, 'memory', 'seed.md'), Buffer.from('# Garden memory\nMira chose sage.\n')],
    [path.join(dataDir, 'workspace', 'garden', 'plot.txt'), Buffer.from('Existing project file.\r\n')],
  ];
  for (const [asset, bytes] of assets) { mkdirSync(path.dirname(asset), { recursive: true }); writeFileSync(asset, bytes); }
  const file = path.join(dataDir, 'workforce.db');
  const db = new Db(file);
  try {
    db.exec(schemaSql(release));
    db.exec(`
      INSERT INTO spaces (id, name, kind, created_at) VALUES ('sp_garden', 'Garden', 'project', ${T});
      INSERT INTO agents (id, name, avatar, template, mode, created_by, created_at, updated_at) VALUES ('ag_mira', 'Mira', 'm', 'manager', 'manager', 'human', ${T}, ${T});
      INSERT INTO conversations (id, title, created_by, created_at, updated_at, space_id) VALUES ('ch_garden', 'Garden chat', 'human', ${T}, ${T}, 'sp_garden');
      INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at) VALUES ('msg_garden', 'ch_garden', 1, 'human', 'human', 'Plant the sage.', ${T});
      INSERT INTO devices (id, name, kind, role, fingerprint, public_key, self, allow)
        VALUES ('dev_laptop', 'Mira’s PC', 'pc', 'owner', 'synthetic-fingerprint', 'synthetic-key', 1, '{}'),
               ('dev_employer', 'Garden office', 'pc', 'owner', 'synthetic-employer', 'synthetic-office-key', 0, '{"joinedAs":"employee"}');
    `);
    db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('device', 'identity', ?, ?)", [IDENTITY, T]);
  } finally { db.close(); }
  return { file, assets };
}

test('0.3.20 data has the schema today\'s baseline and step 114 build: the squashed chain changes nothing for it', () => {
  const released = new Db(':memory:');
  const today = new Db(':memory:');
  try {
    released.exec(schemaSql('0.3.20'));
    assert.equal(storedSchema(released), 114);
    migrate(today, { until: 114 });
    assert.deepEqual(released.all(TABLES), today.all(TABLES));
    assert.ok(MIN_UPGRADE_SCHEMA <= 114, 'step by step from 0.3.20 on');
  } finally { released.close(); today.close(); }
});

test('7-2.7: a 0.3.20 profile updates to this schema with its work, chats, search, paired PC and files; one copy; the cleanup task once', (t) => {
  const dataDir = tempData(t);
  const { file, assets } = profile(dataDir, '0.3.20');
  const raw = new Db(file);
  try {
    raw.exec(`
      INSERT INTO tasks (id, conversation_id, kind, title, notes, assignee_kind, created_by, created_at, updated_at, space_id, source)
        VALUES ('task_garden', 'ch_garden', 'quest', 'Garden work', 'Keep the old notes.', 'human', 'human', ${T}, ${T}, 'sp_garden', 'chat:ch_garden');
      INSERT INTO tasks (id, parent_id, title, assignee_kind, "at", minutes, created_by, created_at, updated_at)
        VALUES ('task_sage', 'task_garden', 'Plant sage', 'human', ${T + 3600000}, 15, 'human', ${T}, ${T});
      INSERT INTO tasks_fts (rowid, task_id, text) SELECT rowid, id, 'Plant sage' FROM tasks WHERE id = 'task_sage';
    `);
    assert.deepEqual(raw.all('PRAGMA foreign_key_check'), []);
  } finally { raw.close(); }
  assert.equal(upgradePending(file), true, 'the update notice: step by step');

  const options = { file, dataDir, version: '0.3.71', freeBytes: () => Infinity };
  const db = openDatabase(options);
  try {
    assert.equal(storedSchema(db), SCHEMA_VERSION);
    assert.deepEqual(db.all('PRAGMA foreign_key_check'), []);
    assert.equal(db.get<{ body: string }>("SELECT body FROM messages WHERE id = 'msg_garden' AND conversation_id = 'ch_garden'")?.body, 'Plant the sage.');
    assert.deepEqual({ ...db.get<Record<string, unknown>>("SELECT kind, notes, space_id FROM tasks WHERE id = 'task_garden'") },
      { kind: 'quest', notes: 'Keep the old notes.', space_id: 'sp_garden' });
    assert.deepEqual({ ...db.get<Record<string, unknown>>("SELECT parent_id, at, minutes FROM tasks WHERE id = 'task_sage'") },
      { parent_id: 'task_garden', at: T + 3600000, minutes: 15 });
    assert.equal(db.get<{ task_id: string }>("SELECT task_id FROM tasks_fts WHERE tasks_fts MATCH 'sage'")?.task_id, 'task_sage');
    assert.equal(db.get<{ value: string }>("SELECT value FROM kv WHERE ns = 'device' AND key = 'identity'")?.value, IDENTITY);
    assert.equal(isSeat(db, 'ever'), true, 'the employer link is still recognized by company sync');
  } finally { db.close(); }
  for (const [asset, bytes] of assets) assert.deepEqual(readFileSync(asset), bytes);
  assert.equal(upgradePending(file), false);
  assert.deepEqual(listQuarantine(dataDir), [], 'nothing set aside');
  const copies = listUpgradeBackups(dataDir);
  assert.deepEqual(copies.map((copy) => [copy.id, copy.schema, typeof copy.migratedAt]), [['0.3.71-s114', 114, 'number']]);
  const backup = new DatabaseSync(upgradeBackupFile(dataDir, copies[0].id)!, { readOnly: true });
  try { assert.equal(backup.prepare("SELECT body FROM messages WHERE id = 'msg_garden'").get()?.body, 'Plant the sage.'); } finally { backup.close(); }

  openDatabase(options).close();
  assert.deepEqual(listUpgradeBackups(dataDir), copies, 'a second start takes no copy');

  const clientIds: string[] = [];
  const s = {
    paths: { data: dataDir }, log: { info() {}, warn() {}, error() {}, debug() {} },
    org: { list: () => [{ id: 'ag_mira', name: 'Mira', template: 'manager', mode: 'manager', createdAt: T, updatedAt: T }] },
    tasks: { create: (_input: unknown, o: { clientId: string }) => { if (!clientIds.includes(o.clientId)) clientIds.push(o.clientId); return { id: 'tk_1' }; } },
  } as unknown as Services;
  assert.equal(giveCleanupTask(s, '0.3.71'), true);
  giveCleanupTask(s, '0.3.71');
  assert.equal(clientIds.length, 1, 'the Manager suggests a new company or a cleanup, once');
});

for (const [release, schema] of [['0.3.3', 91], ['0.3.9', 103]] as const) {
  test(`${release} data (schema ${schema}, below the floor): carried table by table, the start goes on, the old file kept whole`, (t) => {
    const dataDir = tempData(t);
    const { file, assets } = profile(dataDir, release);
    assert.equal(upgradePending(file), false, 'no step-by-step update below the floor');
    const options = { file, dataDir, version: '0.3.71', freeBytes: () => Infinity };
    const db = openDatabase(options);
    try {
      assert.equal(storedSchema(db), SCHEMA_VERSION);
      assert.equal(db.get<{ body: string }>("SELECT body FROM messages WHERE id = 'msg_garden'")?.body, 'Plant the sage.', 'chats come over');
      assert.equal(db.get<{ name: string }>("SELECT name FROM agents WHERE id = 'ag_mira'")?.name, 'Mira');
      assert.equal(db.get<{ value: string }>("SELECT value FROM kv WHERE ns = 'device' AND key = 'identity'")?.value, IDENTITY, 'the PC keeps its identity');
    } finally { db.close(); }
    for (const [asset, bytes] of assets) assert.deepEqual(readFileSync(asset), bytes);
    const [report] = listQuarantine(dataDir);
    assert.deepEqual([report.reason, report.fromSchema, report.toSchema], ['schema_older', schema, SCHEMA_VERSION]);
    const kept = new DatabaseSync(path.join(report.folder, 'workforce.db'), { readOnly: true });
    try {
      assert.equal(kept.prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value, String(schema), 'the old file untouched');
      assert.equal(kept.prepare("SELECT body FROM messages WHERE id = 'msg_garden'").get()?.body, 'Plant the sage.');
    } finally { kept.close(); }
    openDatabase(options).close();
    assert.equal(listQuarantine(dataDir).length, 1, 'the next start opens normally');
  });
}
