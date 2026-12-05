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
import { holdsA2aData } from '../../../src/runtime/db/a2a-schema.ts';
import { checkBackup } from '../../../src/runtime/portability/backup.ts';
import { ensurePreUpgradeBackup, listUpgradeBackups, upgradeBackupFile } from '../../../src/runtime/db/upgrade.ts';
import { createKey } from '../../../src/runtime/a2a/keys.ts';
import { INTAKE_MARK } from '../../../src/runtime/a2a/identity.ts';
import { idOf, until } from '../devices/mesh-nodes.ts';
import { memoryDb, silentLog } from '../devices/fakes.ts';
import { portabilityFixture } from '../portability/fixture.ts';
import { agent, harness } from '../chat/harness.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { DeviceMesh } from '../../../src/runtime/devices/mesh.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { A2A, floorOf, pair, pcs, raise, resetNet, type Gate } from './floor-rig.ts';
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
];
/** The version floor is network state (devices/floor.ts FLOOR_KV), not A2A data: a row an older Autark ignores. */
const FLOOR_ROW = `INSERT INTO kv (ns, key, value, updated_at) VALUES ('devices', 'floor', '4', 1)`;

/**
 * Every way the first A2A data reaches a data file, by the code that writes it – the sync's own table writes included (what a
 * linked PC delivers: devices/sync/tables.ts). `has` is whether the data is there afterwards.
 */
interface Writer { label: string; write: (h: Rig) => void; has: (h: Rig) => boolean }
const SYNC_REQUEST_ID = 'tsk_sync_anfrage';
const SYNC_AGENT_ID = 'ag_sync_annahme';
/** The rows a PC with A2A would send: its request and its intake agent, read from its own store. */
function senderRows() {
  const sender = harness();
  sender.tasks.create({ title: 'Erfundene Anfrage', assigneeKind: 'human', createdBy: SYSTEM_ID, origin: { source: 'a2a:key_erfunden', label: 'A2A agent Probe' } } as never);
  new AgentRepo(sender.db).save(agent(SYNC_AGENT_ID, 'A2A-Annahme', { template: INTAKE_MARK, createdAt: 1 }));
  const request = { ...sender.db.get<Record<string, unknown>>(`SELECT * FROM tasks WHERE source LIKE 'a2a:%'`)!, id: SYNC_REQUEST_ID };
  const intake = { ...sender.db.get<Record<string, unknown>>('SELECT * FROM agents WHERE id = ?', [SYNC_AGENT_ID])! };
  return { request, intake };
}
const hasKey = (h: Rig) => h.db.get(`SELECT 1 FROM tokens WHERE kind = 'a2a'`) !== undefined;
const hasRequest = (h: Rig) => h.db.get(`SELECT 1 FROM tasks WHERE source LIKE 'a2a:%'`) !== undefined;
const hasIntake = (h: Rig) => h.db.get(`SELECT 1 FROM agents WHERE template = ?`, [INTAKE_MARK]) !== undefined;
const hasKv = (h: Rig) => h.db.get(`SELECT 1 FROM kv WHERE ns = 'a2a'`) !== undefined;
const WRITERS: Writer[] = [
  { label: 'a key (createKey)', write: (h) => { createKey({ db: h.db, clock } as never, { label: 'Probe', skills: ['ask'] }); }, has: hasKey },
  { label: 'the first request row (the task service, origin a2a:<key>)', write: (h) => { h.tasks.create({ title: 'Erfundene Anfrage', assigneeKind: 'human', createdBy: SYSTEM_ID, origin: { source: 'a2a:key_erfunden', label: 'A2A agent Probe' } } as never); }, has: hasRequest },
  { label: 'the intake agent (the agent store)', write: (h) => new AgentRepo(h.db).save(agent('ag_annahme', 'A2A-Annahme', { template: INTAKE_MARK, createdAt: 1 })), has: hasIntake },
  { label: 'the intake mark put on an existing agent', write: (h) => { new AgentRepo(h.db).save(agent('ag_kim', 'Kim', { createdAt: 1 })); h.db.run('UPDATE agents SET template = ? WHERE id = ?', [INTAKE_MARK, 'ag_kim']); }, has: hasIntake },
  { label: 'A2A\'s kv (the intake id, a lineage, a former holder)', write: (h) => { h.db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('a2a', 'intake', 'ag_x', 1)`); }, has: hasKv },
  { label: 'a request a linked PC delivers (the sync\'s tasks write)', write: (h) => { const { request } = senderRows(); h.db.tx(() => TABLE.get('tasks')!.write!({ ...request }, { s: h.services as never, first: false }, false)); }, has: hasRequest },
  { label: 'an intake agent a linked PC delivers (the sync\'s agents write)', write: (h) => { const { intake } = senderRows(); h.db.tx(() => TABLE.get('agents')!.write!({ ...intake }, { s: h.services as never, first: false }, false)); }, has: hasIntake },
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

test('the raised version floor alone is network state, no A2A data (Felix #449): own raise, a floor a peer tells, a restart, an open – schema stays 128 and the release before opens the file', async () => {
  resetNet();
  const [a] = await pcs({ name: 'Annahme' });
  assert.equal(raise(a), A2A);
  assert.equal(a.db.get<{ value: string }>(`SELECT value FROM kv WHERE ns = 'devices' AND key = 'floor'`)?.value, '4', 'the floor is stored for good');
  assert.equal(schemaOf(a.db), OLD_SCHEMA, 'own raise, stored: no marker');
  assert.ok(oldOpens(schemaOf(a.db)));
  assert.equal(holdsA2aData(a.db), false, 'a stored floor is not A2A data');
  const again = new DeviceMesh({ db: a.db, identity: a.identity, clock: a.clock, log: silentLog, bus: new Bus(), timers: a.timers, dial: async () => { throw new Error('offline'); } }) as unknown as Gate;
  assert.equal(again.floor?.(), A2A, 'after a restart the floor is read from kv again');
  assert.deepEqual(migrate(a.db), { from: OLD_SCHEMA, to: OLD_SCHEMA }, 'an open finds the floor and marks nothing');
  assert.equal(schemaOf(a.db), OLD_SCHEMA);

  const plain = memoryDb();
  withoutMarker(plain);
  plain.run(FLOOR_ROW);
  assert.deepEqual(migrate(plain), { from: OLD_SCHEMA, to: OLD_SCHEMA }, 'a floor row alone found at an open: not a trace');
  assert.equal(schemaOf(plain), OLD_SCHEMA);
});

test('a floor a peer tells and the confirmation it answers: both PCs store and read the floor, neither is marked (Felix #449)', async () => {
  resetNet();
  const [a, b] = await pcs({ name: 'Annahme' }, { name: 'Buero' });
  assert.equal(raise(a), A2A);
  await pair(a, b);
  await until(() => a.mesh.online(idOf(b)) && b.mesh.online(idOf(a)), 'the link, confirmed both ways');
  assert.equal(floorOf(b), A2A, 'the peer took the told floor …');
  assert.equal(b.db.get<{ value: string }>(`SELECT value FROM kv WHERE ns = 'devices' AND key = 'floor'`)?.value, '4', '… and stored it');
  assert.equal(schemaOf(b.db), OLD_SCHEMA, 'receiving the floor (the peer\'s raise, its answer) marks nothing');
  assert.equal(schemaOf(a.db), OLD_SCHEMA, 'the confirmation received marks nothing');
  assert.ok(oldOpens(schemaOf(a.db)) && oldOpens(schemaOf(b.db)));
});

for (const writer of WRITERS) {
  test(`the first A2A data and the marker are one write – ${writer.label}: both stand or neither`, () => {
    const done = harness();
    assert.equal(schemaOf(done.db), OLD_SCHEMA, `${writer.label}: before`);
    writer.write(done);
    assert.ok(writer.has(done), `${writer.label}: the data is there`);
    assert.equal(schemaOf(done.db), 129, `${writer.label}: and the marker with it, at once (no open in between)`);
    assert.ok(!oldOpens(schemaOf(done.db)), `${writer.label}: the release before refuses the file`);

    const aborted = harness(); // a write that is cut off in the middle: neither stands
    assert.throws(() => aborted.db.tx(() => { writer.write(aborted); throw new Error('cut off'); }), /cut off/);
    assert.equal(writer.has(aborted), false, `${writer.label}: cut off – no data`);
    assert.equal(schemaOf(aborted.db), OLD_SCHEMA, `${writer.label}: cut off – no marker`);

    const refused = harness(); // a marker that cannot be written: the data is not written either
    refused.db.exec(`CREATE TRIGGER marker_refused BEFORE UPDATE ON meta BEGIN SELECT RAISE(ABORT, 'marker refused'); END`);
    try { writer.write(refused); } catch { /* the write may refuse */ }
    assert.equal(writer.has(refused), false, `${writer.label}: no marker – no data (never data without marker)`);
    assert.equal(schemaOf(refused.db), OLD_SCHEMA, `${writer.label}: and no half marker`);
  });
}

test('A2A data marks the data file as it arises – a key – and any trace found at an open marks it too', async () => {
  const keyed = memoryDb();
  withoutMarker(keyed);
  createKey({ db: keyed, clock } as never, { label: 'Probe', skills: ['ask'] });
  assert.equal(schemaOf(keyed), 129, 'a key is A2A data: marked with it');
  assert.ok(!oldOpens(schemaOf(keyed)), 'the release before refuses it');

  resetNet();
  const [a] = await pcs({ name: 'Annahme' });
  assert.equal(raise(a), A2A);
  assert.equal(schemaOf(a.db), OLD_SCHEMA, 'the floor alone leaves the file at 128');
  createKey({ db: a.db, clock } as never, { label: 'Probe', skills: ['ask'] });
  assert.equal(schemaOf(a.db), 129, 'the first key marks it – the floor stays');
  assert.equal(floorOf(a), A2A);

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

test('the triggers that write the marker come back at an open – a table rebuilt by a later migration, a file restored from a copy without them', () => {
  const db = memoryDb();
  const names = () => db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'a2a_marker_%'`).map((row) => row.name);
  const standing = names();
  assert.equal(standing.length, 10, 'one for an insert and one for an update on each of the five ways (Felix #452: the agent\'s former-holder flag is the fifth)');
  for (const name of standing) db.exec(`DROP TRIGGER ${name}`);
  db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('a2a', 'held:ag_x', '1', 1)`);
  assert.equal(schemaOf(db), OLD_SCHEMA, 'without the triggers the row alone marks nothing …');
  migrate(db);
  assert.deepEqual(names().sort(), standing.sort(), '… the next open puts them back …');
  assert.equal(schemaOf(db), 129, '… and marks what it finds');
  const other = memoryDb();
  other.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('a2a', 'held:ag_y', '1', 1)`);
  assert.equal(schemaOf(other), 129, 'with them the row marks at once');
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

    f.db.run(FLOOR_ROW); // a raised floor, stored: network state – the copies stay openable by the release before
    const floored = checkBackup((await f.portability.backup(path.join(f.root, 'floor-backup'))).path);
    assert.equal(floored.schemaVersion, OLD_SCHEMA, 'a backup with a stored floor and no A2A data: still 128');
    assert.ok(oldOpens(ensurePreUpgradeBackup(f.db, { file: path.join(f.paths.data, 'workforce.db'), dataDir: f.paths.data, version: '0.3.30b', from: schemaOf(f.db) }).schema), 'and its pre-update copy');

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
