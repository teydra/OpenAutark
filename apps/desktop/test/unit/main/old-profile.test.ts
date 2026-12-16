// main/old-profile.ts (04.12.2026): an old profile this version cannot open goes aside as a whole folder at start, the
// fresh folder starts as a first run and notes where the data lies; data from a newer app, a failed safety copy and
// supported data stay where they are (repair screen or normal upgrade); a rename that keeps failing moves nothing.

import '../db/synthetic-replacement.ts';
import { assertDisabled, unchanged, windows } from '../db/replacement-refusal.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyFreshStart, stageFreshStart, asideName, heldByRunningApp, moveAsideOldProfile, oldProfileVerdict, RETRIES } from '../../../src/main/old-profile.ts';
import { isCompanyId } from '../../../src/shared/model/companies.ts';
import { MIN_UPGRADE_SCHEMA, OLD_FOLDER, OLD_PROFILE_FILE, oldProfileLine, parseOldProfileNote } from '../../../src/shared/model/old-profile.ts';
import { MIN_UPGRADE_SCHEMA as RUNTIME_FLOOR, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { isUpgradeError, openDatabase, storedSchema } from '../../../src/runtime/db/upgrade.ts';
import { writeOldProfile } from '../repair/old-profile.ts';

const VERSION = '0.3.29';
const NOW = Date.UTC(2026, 11, 4, 18, 30, 0);

function assertHeld(dataDir: string) {
  assert.ok(oldProfileVerdict(dataDir, VERSION), 'profile qualifies for displacement');
  const check = unchanged(path.dirname(dataDir));
  let renames = 0;
  assert.deepEqual(moveAsideOldProfile({ dataDir, version: VERSION, now: () => NOW, rename: () => { renames++; } }), { kind: 'held' });
  assert.equal(renames, 0);
  check();
}

function temp(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-old-profile-aside-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/** A profile as an old Autark left it: a database at `schema`, settings, logs, a nested file. */
function oldProfile(dir: string, schema: number): void {
  mkdirSync(path.join(dir, 'logs'), { recursive: true });
  mkdirSync(path.join(dir, 'agents', 'ag_1'), { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'workforce.db'));
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT);`);
  db.prepare(`INSERT INTO meta (key, value) VALUES ('schema', ?)`).run(String(schema));
  db.prepare(`INSERT INTO tasks (id, title) VALUES ('t_1', 'Launch flyer')`).run();
  db.close();
  writeFileSync(path.join(dir, 'settings.json'), '{"profile":{"name":"Test Person"}}\n');
  writeFileSync(path.join(dir, 'logs', 'runtime.log'), 'an old line\n');
  writeFileSync(path.join(dir, 'agents', 'ag_1', 'SYSTEM.md'), '# Mira\nKeep the team small.\n');
  writeFileSync(path.join(dir, 'boot.json'), JSON.stringify({ version: '0.3.28', attempts: 1, phase: 'repair', at: 1, repair: { code: 'migration_failed', version: '0.3.28', dataSchema: schema, at: 1 } }));
}

/** Every file under `dir` with its SHA-256 (relative posix paths). */
function hashes(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (sub: string) => {
    for (const name of readdirSync(path.join(dir, sub))) {
      const rel = sub ? `${sub}/${name}` : name;
      if (statSync(path.join(dir, rel)).isDirectory()) walk(rel);
      else out[rel] = createHash('sha256').update(readFileSync(path.join(dir, rel))).digest('hex');
    }
  };
  walk('');
  return out;
}

test('the support floor is one number for main and runtime', () => {
  assert.equal(MIN_UPGRADE_SCHEMA, RUNTIME_FLOOR);
});

test('data of every released schema stays where it is, also after the repair screen of an earlier version', (t) => {
  const parent = temp(t);
  for (const schema of [91, 102, 103]) {
    const data = path.join(parent, `s${schema}`);
    oldProfile(data, schema); // its boot.json: 0.3.28 stopped at the repair screen
    assert.equal(oldProfileVerdict(data, VERSION), undefined, `schema ${schema}`);
    assert.deepEqual(moveAsideOldProfile({ dataDir: data, version: VERSION }), { kind: 'none' });
  }
});

test('a schema-90 profile goes aside whole and byte for byte; the fresh folder starts at this schema and notes where it lies', (t) => {
  const parent = temp(t);
  const data = path.join(parent, 'Autark');
  oldProfile(data, 90);
  // Without the fix the runtime refuses it (the repair screen of 0.3.28; its open leaves the file in WAL mode, as there).
  assert.throws(() => openDatabase({ file: path.join(data, 'workforce.db'), dataDir: data, version: VERSION }), (error: unknown) => isUpgradeError(error) && error.stage === 'migration_failed' && error.dataSchema === 90);
  const before = hashes(data);

  if (windows) return assertHeld(data);
  const result = moveAsideOldProfile({ dataDir: data, version: VERSION, now: () => NOW });
  assert.equal(result.kind, 'moved');
  const aside = path.join(parent, 'Autark-old-2026-12-04T18-30-00');
  assert.equal(result.kind === 'moved' && result.aside, aside);
  assert.deepEqual(hashes(aside), before, 'every file of the old profile, unchanged, under the dated name');
  assert.deepEqual(readdirSync(data).sort(), ['logs', OLD_PROFILE_FILE], 'the fresh folder holds only the note and the log line');
  const log = readFileSync(path.join(data, 'logs', 'main.log'), 'utf8');
  assert.match(log, /old profile set aside \(older_schema, schema 90\): Autark-old-2026-12-04T18-30-00 – nothing deleted/);
  assert.ok(!log.includes(parent), 'no path beyond the folder name in the log');

  const note = parseOldProfileNote(readFileSync(path.join(data, OLD_PROFILE_FILE), 'utf8'));
  assert.deepEqual(note, { reason: 'older_schema', schema: 90, path: aside, at: NOW });
  assert.equal(oldProfileLine(note!), `Your old Autark data is kept in ${aside}. Nothing was deleted.`);

  // The runtime's start on the fresh folder: a first run at this version's schema.
  const db = openDatabase({ file: path.join(data, 'workforce.db'), dataDir: data, version: VERSION });
  try { assert.equal(storedSchema(db), SCHEMA_VERSION); } finally { db.close(); }
  // The second start leaves everything where it is.
  assert.deepEqual(moveAsideOldProfile({ dataDir: data, version: VERSION, now: () => NOW + 60_000 }), { kind: 'none' });
  assert.deepEqual(readdirSync(parent).sort(), ['.Autark-old-2026-12-04T18-30-00.workforce-lock', '.Autark.workforce-lock', 'Autark', 'Autark-old-2026-12-04T18-30-00']);
  assert.deepEqual(hashes(aside), before);
});

test('an unreadable database goes aside; data from a newer app, supported data and a failed safety copy stay', (t) => {
  const parent = temp(t);
  const broken = path.join(parent, 'broken');
  mkdirSync(broken);
  writeFileSync(path.join(broken, 'workforce.db'), Buffer.alloc(8192, 0x5a));
  assert.deepEqual(oldProfileVerdict(broken, VERSION), { reason: 'unreadable' });
  if (windows) assertHeld(broken);
  else {
    const moved = moveAsideOldProfile({ dataDir: broken, version: VERSION, now: () => NOW });
    assert.equal(moved.kind, 'moved');
    assert.ok(existsSync(path.join(parent, 'broken-old-2026-12-04T18-30-00', 'workforce.db')));
  }

  const newer = path.join(parent, 'newer');
  oldProfile(newer, SCHEMA_VERSION + 5);
  const before = hashes(newer);
  assert.deepEqual(moveAsideOldProfile({ dataDir: newer, version: VERSION }), { kind: 'none' });
  assert.deepEqual(hashes(newer), before, 'a downgrade keeps its data where it is');
  assert.throws(() => openDatabase({ file: path.join(newer, 'workforce.db'), dataDir: newer, version: VERSION }), (error: unknown) => isUpgradeError(error) && error.stage === 'schema_newer');

  const supported = path.join(parent, 'supported');
  writeOldProfile(supported);
  assert.equal(oldProfileVerdict(supported, VERSION), undefined, 'a supported schema migrates as before');

  writeFileSync(path.join(supported, 'boot.json'), JSON.stringify({ version: VERSION, attempts: 1, phase: 'repair', at: 1, repair: { code: 'backup_failed', version: VERSION, dataSchema: MIN_UPGRADE_SCHEMA + 2, at: 1 } }));
  assert.equal(oldProfileVerdict(supported, VERSION), undefined, 'no room for the safety copy: the repair screen says so, nothing moves');
});

test('a migration of supported data that failed at the last start of this version goes aside at the next start', (t) => {
  const parent = temp(t);
  const data = path.join(parent, 'Autark');
  writeOldProfile(data);
  const journal = (version: string) => writeFileSync(path.join(data, 'boot.json'), JSON.stringify({ version, attempts: 1, phase: 'repair', at: 1, repair: { code: 'migration_failed', version, dataSchema: MIN_UPGRADE_SCHEMA + 3, at: 1 } }));
  journal('0.3.28');
  assert.equal(oldProfileVerdict(data, VERSION), undefined, 'another version\'s failure: this version tries the migration itself');
  journal(VERSION);
  assert.deepEqual(oldProfileVerdict(data, VERSION), { reason: 'migration_failed', schema: MIN_UPGRADE_SCHEMA + 3 });
  if (windows) return assertHeld(data);
  const result = moveAsideOldProfile({ dataDir: data, version: VERSION, now: () => NOW });
  assert.equal(result.kind, 'moved');
  assert.ok(existsSync(path.join(parent, 'Autark-old-2026-12-04T18-30-00', 'boot.json')));
});

test('data only in the folder of the old name: that folder stays, "Autark" starts fresh with the note', (t) => {
  const parent = temp(t);
  const old = path.join(parent, OLD_FOLDER);
  oldProfile(old, 60);
  const before = hashes(old);
  const data = path.join(parent, 'Autark');
  mkdirSync(data);
  writeFileSync(path.join(data, 'boot.json'), '{"version":"0.3.28","attempts":1,"phase":"repair","at":1,"repair":{"code":"migration_failed","version":"0.3.28","at":1}}');
  assert.throws(() => openDatabase({ file: path.join(data, 'workforce.db'), dataDir: data, version: VERSION }), (error: unknown) => isUpgradeError(error) && error.stage === 'migration_failed');

  if (windows) return assertHeld(data);
  const result = moveAsideOldProfile({ dataDir: data, version: VERSION, now: () => NOW });
  assert.equal(result.kind, 'moved');
  assert.deepEqual(hashes(old), before, 'the old name\'s folder is untouched');
  assert.ok(existsSync(path.join(parent, 'Autark-old-2026-12-04T18-30-00', 'boot.json')), 'the repair start\'s leftovers went aside too');
  const note = parseOldProfileNote(readFileSync(path.join(data, OLD_PROFILE_FILE), 'utf8'))!;
  assert.deepEqual(note, { reason: 'old_folder', schema: 60, path: old, at: NOW });
  assert.equal(oldProfileLine(note), `Your old Autark data is kept in ${old}. Nothing was deleted.`);
  const db = openDatabase({ file: path.join(data, 'workforce.db'), dataDir: data, version: VERSION });
  try { assert.equal(storedSchema(db), SCHEMA_VERSION); } finally { db.close(); }
  assert.equal(moveAsideOldProfile({ dataDir: data, version: VERSION }).kind, 'none');
});

test('a folder that stays busy is not moved: nothing changes and the repair screen shows as before', (t) => {
  const parent = temp(t);
  const data = path.join(parent, 'Autark');
  oldProfile(data, 90);
  const before = hashes(data);
  let tries = 0;
  const waits: number[] = [];
  const busy = (_from: string, _to: string) => { tries += 1; throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); };
  const check = windows && unchanged(parent);
  const result = moveAsideOldProfile({ dataDir: data, version: VERSION, now: () => NOW, rename: busy, sleep: (ms) => waits.push(ms) });
  if (check) {
    assert.deepEqual(result, { kind: 'held' });
    assert.equal(tries, 0);
    assert.deepEqual(waits, []);
    return check();
  }
  assert.deepEqual(result, { kind: 'failed', reason: 'older_schema', code: 'EPERM' });
  assert.equal(tries, RETRIES);
  assert.equal(waits.length, RETRIES - 1);
  assert.deepEqual(readdirSync(parent).sort(), ['.Autark-old-2026-12-04T18-30-00.workforce-lock', '.Autark.workforce-lock', 'Autark']);
  const after = hashes(data);
  assert.match(readFileSync(path.join(data, 'logs', 'main.log'), 'utf8'), /could not be set aside \(older_schema, EPERM\)/);
  delete after['logs/main.log'];
  assert.deepEqual(after, before, 'the old data itself is untouched');
  assert.ok(!existsSync(path.join(data, OLD_PROFILE_FILE)));

  // Busy twice, then free (a scanner let go): moved.
  let left = 2;
  const flaky = (from: string, to: string) => { if (left-- > 0) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); renameSync(from, to); };
  assert.equal(moveAsideOldProfile({ dataDir: data, version: VERSION, now: () => NOW, rename: flaky, sleep: () => undefined }).kind, 'moved');
  const moved = hashes(path.join(parent, 'Autark-old-2026-12-04T18-30-00'));
  delete moved['logs/main.log']; // the failed try's one line
  assert.deepEqual(moved, before);
});

test('Windows refuses displacement both with an open lockfile and after close', { skip: process.platform !== 'win32' }, (t) => {
  const parent = temp(t);
  const data = path.join(parent, 'Autark');
  oldProfile(data, 90);
  const handle = openSync(path.join(data, 'lockfile'), 'w');
  try {
    assertHeld(data);
    // Test the filesystem separately. The policy never reaches rename.
    assert.throws(() => renameSync(data, asideName(data, NOW)), { code: /^(EPERM|EACCES|EBUSY)$/ });
    assert.deepEqual(readdirSync(parent).filter(name => !name.endsWith('.workforce-lock')), ['Autark']);
  } finally {
    closeSync(handle);
  }
  assertHeld(data);
});

test('another company\'s folder beside it is not touched; the dated name is no company id and never taken twice', (t) => {
  const companies = path.join(temp(t), 'Autark Companies');
  const old = path.join(companies, 'company-2');
  const current = path.join(companies, 'company-3');
  oldProfile(old, 90);
  writeOldProfile(current);
  const other = hashes(current);
  mkdirSync(path.join(companies, 'company-2-old-2026-12-04T18-30-00'));
  if (windows) {
    assert.equal(path.basename(asideName(old, NOW)), 'company-2-old-2026-12-04T18-30-00-2');
    assert.equal(isCompanyId(path.basename(asideName(old, NOW))), false);
    assertHeld(old);
    assert.deepEqual(hashes(current), other);
    return;
  }
  const result = moveAsideOldProfile({ dataDir: old, version: VERSION, now: () => NOW });
  assert.equal(result.kind === 'moved' && path.basename(result.aside!), 'company-2-old-2026-12-04T18-30-00-2');
  assert.deepEqual(hashes(current), other);
  assert.equal(isCompanyId('company-2-old-2026-12-04T18-30-00-2'), false, 'the company list never shows it as a company');
  assert.equal(path.basename(asideName(old, NOW)), 'company-2-old-2026-12-04T18-30-00-3', 'the next one takes the next number');
});

test('Linux/macOS: a folder a running instance holds (SingletonLock of a live process) is left alone', { skip: process.platform === 'win32' }, (t) => {
  const data = path.join(temp(t), 'Autark');
  oldProfile(data, 90);
  symlinkSync(`${os.hostname()}-${process.pid}`, path.join(data, 'SingletonLock'));
  assert.equal(heldByRunningApp(data, 'linux'), true);
  assert.deepEqual(moveAsideOldProfile({ dataDir: data, version: VERSION }), { kind: 'held' });
  rmSync(path.join(data, 'SingletonLock'));
  symlinkSync(`${os.hostname()}-999999999`, path.join(data, 'SingletonLock'));
  assert.equal(heldByRunningApp(data, 'linux'), false, 'a stale lock of an ended process goes aside with the profile');
});

test('confirmed start moves only the selected numbered company, on the next launch with its one-use token', (t) => {
  const parent = temp(t);
  const primary = path.join(parent, 'Autark');
  oldProfile(primary, SCHEMA_VERSION + 10);
  const dir = path.join(parent, 'Autark Companies', 'company-2');
  oldProfile(dir, SCHEMA_VERSION + 10);
  const before = hashes(dir);
  const primaryBefore = hashes(primary);
  if (windows) return assertDisabled(parent, () => stageFreshStart(dir, VERSION, SCHEMA_VERSION + 10));
  const token = stageFreshStart(dir, VERSION, SCHEMA_VERSION + 10);
  assert.deepEqual(applyFreshStart({ dataDir: primary, version: VERSION }, token).kind, 'failed');
  assert.deepEqual(hashes(primary), primaryBefore);
  assert.equal(applyFreshStart({ dataDir: dir, version: '0.1.0' }, token).kind, 'failed');
  const moved = applyFreshStart({ dataDir: dir, version: VERSION }, token);
  assert.equal(moved.kind, 'moved');
  if (moved.kind !== 'moved') return;
  assert.equal(path.dirname(moved.aside), path.dirname(dir));
  assert.deepEqual(hashes(moved.aside), before);
  const note = parseOldProfileNote(readFileSync(path.join(dir, OLD_PROFILE_FILE), 'utf8'));
  assert.deepEqual(note, moved.note);
  assert.equal(note?.path, moved.aside);
  assert.equal(note?.schema, SCHEMA_VERSION + 10);
  assert.equal(applyFreshStart({ dataDir: dir, version: VERSION }, token).kind, 'failed');
  assert.deepEqual(readdirSync(dir), [OLD_PROFILE_FILE]);
});

test('confirmed start reports a failed rename and keeps all data in place; a failed second rename rolls back', (t) => {
  const parent = temp(t);
  const dir = path.join(parent, 'Autark');
  oldProfile(dir, SCHEMA_VERSION + 5);
  const before = hashes(dir);
  if (windows) return assertDisabled(parent, () => stageFreshStart(dir, VERSION));
  for (const fail of ['first', 'second']) {
    const token = stageFreshStart(dir, VERSION);
    const result = applyFreshStart({
      dataDir: dir, version: VERSION, sleep: () => undefined,
      rename: (from, to) => {
        if ((fail === 'first' && from === dir) || (fail === 'second' && path.basename(from).startsWith('.autark-fresh-'))) {
          throw Object.assign(new Error('locked'), { code: 'EPERM' });
        }
        renameSync(from, to);
      },
    }, token);
    assert.equal(result.kind, 'failed');
    if (result.kind === 'failed') assert.match(result.message, /Your data folder was not moved/);
    assert.deepEqual(hashes(dir), before);
    assert.deepEqual(readdirSync(parent).filter(name => !name.endsWith('.workforce-lock')), ['Autark']);
  }
});
