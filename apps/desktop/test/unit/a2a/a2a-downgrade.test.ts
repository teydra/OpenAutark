// A2A downgrade protection, Konrad #2283 / Felix #446 (05.12.2026): a data file that holds no A2A data stays what it was – schema 128,
// openable by 0.3.29 – and a data file that holds A2A data (a key, a foreign agent's request, the intake agent, A2A's own kv, a
// raised version floor) carries schema 129 from the moment it holds it, so the Autark before A2A refuses it at the door ("newer
// than this app", db/migrate.ts) before it reads a row – in the live data and in every copy of it (backup and its restore, the
// pre-update copy the repair screen restores). The step 129 is not a migration for everyone any more: it is a marker, written
// with the first A2A data (db/a2a-schema.ts), and this release opens it (KNOWN_SCHEMA).
// The old runtime is not run here: `oldOpens` is its check, copied from v0.3.29 (apps/desktop/src/runtime/db/migrate.ts
// `from > SCHEMA_VERSION` throws; portability/backup.ts checkBackup and repair/service.ts restore compare the same way, with
// SCHEMA_VERSION 128). The data and the keys are invented.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { checkBackup } from '../../../src/runtime/portability/backup.ts';
import { ensurePreUpgradeBackup, listUpgradeBackups, upgradeBackupFile } from '../../../src/runtime/db/upgrade.ts';
import { createKey } from '../../../src/runtime/a2a/keys.ts';
import { INTAKE_MARK } from '../../../src/runtime/a2a/identity.ts';
import { idOf, until } from '../devices/mesh-nodes.ts';
import { memoryDb } from '../devices/fakes.ts';
import { portabilityFixture } from '../portability/fixture.ts';
import { agent, harness } from '../chat/harness.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { A2A, pair, pcs, raise, resetNet } from './floor-rig.ts';
import type { Db } from '../../../src/runtime/db/database.ts';

const OLD_SCHEMA = 128; // v0.3.29's SCHEMA_VERSION: a data file above it is refused
const schemaOf = (db: Db) => Number(db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`)?.value);
const oldOpens = (schema: number) => schema <= OLD_SCHEMA;
/** The data as a PC of the release before would have left it: no marker. */
const withoutMarker = (db: Db) => db.run(`UPDATE meta SET value = '128' WHERE key = 'schema'`);
const clock = { now: () => 1_000 };
/** One trace of A2A data by its raw row – what a sync or an older start of this release leaves. */
type Rig = ReturnType<typeof harness>;
const TRACES: Array<[string, (h: Rig) => void]> = [
  ['a key', (h) => h.db.run(`INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES ('tok_1', 'key_erfunden', 'a2a', 'h', '{}', 'Probe', 1)`)],
  ['a foreign agent\'s request', (h) => { const task = h.tasks.create({ title: 'Erfundene Anfrage', assigneeKind: 'human', createdBy: SYSTEM_ID }); h.db.run('UPDATE tasks SET source = ? WHERE id = ?', ['a2a:key_erfunden', task.id]); }],
  ['the intake agent', (h) => new AgentRepo(h.db).save(agent('ag_annahme', 'A2A-Annahme', { template: INTAKE_MARK, createdAt: 1 }))],
  ['A2A\'s own kv', (h) => h.db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('a2a', 'held:ag_x', '1', 1)`)],
  ['a raised version floor', (h) => h.db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('devices', 'floor', '4', 1)`)],
];
test('no A2A data: the data stays at schema 128 – fresh, upgraded, reopened, with other rows, with linked PCs – and the release before opens it', async () => {
  const fresh = memoryDb();
  assert.equal(schemaOf(fresh), OLD_SCHEMA, 'a fresh database carries no A2A marker');
  assert.ok(oldOpens(schemaOf(fresh)));
  const upgraded = memoryDb();
  withoutMarker(upgraded);
  migrate(upgraded);
  assert.equal(schemaOf(upgraded), OLD_SCHEMA, 'reopened: nothing to mark');
  const h = harness();
  h.tasks.create({ title: 'Erfundene Aufgabe', assigneeKind: 'human', createdBy: SYSTEM_ID });
  h.db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('other', 'x', '1', 1)`);
  h.db.run(`INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES ('tok_2', 'dev', 'bridge', 'h', '{}', 'Brücke', 1)`);
  migrate(h.db);
  assert.equal(schemaOf(h.db), OLD_SCHEMA, 'ordinary rows, another kind of token: no marker');
  resetNet();
  const [a, b] = await pcs({ name: 'Annahme' }, { name: 'Buero' });
  await pair(a, b);
  await until(() => a.mesh.online(idOf(b)) && b.mesh.online(idOf(a)), 'the link');
  assert.equal(schemaOf(a.db), OLD_SCHEMA, 'two linked PCs without A2A: no marker');
  assert.equal(schemaOf(b.db), OLD_SCHEMA);
});

test('A2A data marks the data file as it arises – a key, a raised floor – and any trace found at an open marks it too', async () => {
  const keyed = memoryDb();
  withoutMarker(keyed);
  createKey({ db: keyed, clock } as never, { label: 'Probe', skills: ['ask'] });
  assert.equal(schemaOf(keyed), 129, 'a key is A2A data: marked with it');
  assert.ok(!oldOpens(schemaOf(keyed)), 'the release before refuses it');

  resetNet();
  const [a] = await pcs({ name: 'Annahme' });
  assert.equal(schemaOf(a.db), OLD_SCHEMA);
  assert.equal(raise(a), A2A);
  assert.equal(schemaOf(a.db), 129, 'the floor and the marker are stored together');

  for (const [label, put] of TRACES) {
    const { db, ...rest } = harness();
    withoutMarker(db);
    put({ db, ...rest } as Rig);
    migrate(db);
    assert.equal(schemaOf(db), 129, `${label}: found at an open and marked`);
    assert.ok(!oldOpens(schemaOf(db)), `${label}: the release before refuses it`);
    assert.deepEqual(migrate(db), { from: 129, to: 128 }, `${label}: this release opens its own marked data`);
  }
});

test('a floor that could not be stored leaves no marker: no A2A data was made, the way back stays', async () => {
  resetNet();
  const [a] = await pcs({ name: 'Annahme' });
  const run = a.db.run.bind(a.db);
  a.db.run = ((sql: string, params?: never) => { if (/INSERT INTO kv/.test(sql)) throw new Error('disk full'); return run(sql, params); }) as typeof a.db.run;
  assert.ok(raise(a) < A2A);
  assert.equal(schemaOf(a.db), OLD_SCHEMA, 'the write and the marker are one: neither stands');
});

test('copies carry it: a backup (and so its restore) and the pre-update copy of the repair screen – marked with A2A data, openable by the release before without', async () => {
  const f = portabilityFixture({ fileDb: true });
  try {
    const plain = await f.portability.backup();
    const plainManifest = checkBackup(plain.path);
    assert.equal(plainManifest.schemaVersion, OLD_SCHEMA, 'a backup of data without A2A: the release before restores it');
    assert.ok(oldOpens(plainManifest.schemaVersion as number));
    const plainCopy = ensurePreUpgradeBackup(f.db, { file: path.join(f.paths.data, 'workforce.db'), dataDir: f.paths.data, version: '0.3.30', from: schemaOf(f.db) });
    assert.ok(oldOpens(plainCopy.schema), 'and its pre-update copy');

    createKey(f.s as never, { label: 'Probe', skills: ['ask'] });
    const marked = await f.portability.backup(path.join(f.root, 'second-backup'));
    const manifest = checkBackup(marked.path); // this release restores it
    assert.equal(manifest.schemaVersion, 129);
    assert.ok(!oldOpens(manifest.schemaVersion as number), 'the release before refuses the backup – checkBackup compares the manifest');
    const copy = new DatabaseSync(path.join(marked.path, 'workforce.db'));
    try { assert.equal(Number((copy.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get() as { value: string }).value), 129, 'and the data file inside says the same'); } finally { copy.close(); }

    mkdirSync(path.join(f.paths.data, 'backups'), { recursive: true });
    const repair = ensurePreUpgradeBackup(f.db, { file: path.join(f.paths.data, 'workforce.db'), dataDir: f.paths.data, version: '0.3.31', from: schemaOf(f.db) });
    assert.equal(repair.schema, 129);
    assert.ok(!oldOpens(repair.schema), 'the release before refuses the repair copy (repair/service.ts restore compares copy.schema)');
    const file = upgradeBackupFile(f.paths.data, repair.id)!;
    assert.ok(listUpgradeBackups(f.paths.data).some((info) => info.id === repair.id));
    const inside = new DatabaseSync(file);
    try { assert.equal(Number((inside.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get() as { value: string }).value), 129); } finally { inside.close(); }
    assert.ok(readFileSync(file).length > 0);
  } finally { f.cleanup(); }
});
