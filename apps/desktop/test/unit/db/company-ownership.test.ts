import './synthetic-replacement.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFileSync, linkSync, symlinkSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { companyOwnership, replacementEnabled, replacementPolicy, REPLACING, RESTORE_MARKER } from '../../../src/host/company-ownership.ts';
import { assertDisabled, requestToken, unchanged, windows } from './replacement-refusal.ts';
import { spawn } from '../../../src/host/child-process.ts';
import { readSchema } from '../../../src/host/aside-profile.ts';
import { createNodeHost } from '../../../src/runtime/host-node.ts';
import type { Host } from '../../../src/runtime/host.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { openDatabase, upgradePending } from '../../../src/runtime/db/upgrade.ts';
import { droppedLoginFiles } from '../../../src/runtime/devices/sync/login-cleanup.ts';
import { OldDb } from '../../../src/runtime/old-data/read-db.ts';
import { stageRestore } from '../../../src/runtime/portability/restore.ts';
import { dataSchema } from '../../../src/runtime/repair/diagnostics.ts';
import { syncedCopy } from '../accounts/synced-copy.ts';

const child = fileURLToPath(new URL('./ownership-child.mjs', import.meta.url));
const conflict = { code: 'conflict' };

async function assertStartupBlocked(dir: string) {
  const options = { dataDir: dir, resourcesDir: dir, workspaceDir: dir, staticDir: dir, version: 'test', launchToken: 'test', fakeEngine: true };
  assert.throws(() => createNodeHost(options), conflict);
  const { createRuntime } = await import('../../../src/runtime/main.ts');
  for (const kind of ['electron', 'node'] as const) {
    const host = { kind, app: { dataDir: dir } } as Host;
    await assert.rejects(createRuntime({ ...options, host }), conflict);
  }
  assert.equal(existsSync(path.join(dir, 'runtime.key')), false);
}

for (const entry of ['restore', 'repair']) {
  test(`${entry} excludes existing and arriving company handles across processes`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'wf-ownership-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = path.join(root, 'first');
    const file = path.join(dir, 'workforce.db');
    const backup = entry === 'restore' ? path.join(root, 'snapshot') : path.join(dir, 'backups', 'pre-upgrade');
    mkdirSync(dir);
    mkdirSync(backup, { recursive: true });
    const copy = path.join(backup, entry === 'restore' ? 'workforce.db' : 'copy.db');
    for (const [name, until] of [[file, 113], [copy, 114]] as const) {
      const db = new Db(name);
      migrate(db, { until });
      db.close();
    }
    // The test mock verifies clients. Windows must still veto replacement.
    assert.equal(replacementPolicy.verified(), true);
    assert.equal(replacementEnabled(), !windows);
    if (entry === 'restore') {
      writeFileSync(path.join(backup, 'manifest.json'), JSON.stringify({ format: 'workforce-backup', createdAt: 1 }));
      if (windows) assertDisabled(root, () => stageRestore(dir, backup, 1));
      else stageRestore(dir, backup, 1);
    } else {
      writeFileSync(path.join(backup, 'copy.json'), JSON.stringify({ id: 'copy', appVersion: 'test', schema: 114, createdAt: 1 }));
    }
    const original = readFileSync(file);
    const alias = path.join(root, 'company-link');
    symlinkSync(dir, alias, 'junction');
    const args = [child, alias, entry];
    const start = (mode: string) => spawn(process.execPath, [...args, mode], { stdio: 'inherit', timeout: 30000 });
    async function waitFor(proc: ReturnType<typeof start>, stage: string) {
      const ready = path.join(dir, stage + '.ready');
      const deadline = Date.now() + 15000;
      while (!existsSync(ready)) {
        assert.ok(proc.exitCode === null && !proc.signalCode && Date.now() < deadline, stage);
        await delay(10);
      }
      unlinkSync(ready);
    }
    for (const mode of ['reader', 'writer']) {
      const proc = start(mode);
      const exit = once(proc, 'exit');
      try {
        await waitFor(proc, mode);
        assert.throws(() => companyOwnership(dir, 'exclusive'), conflict);
      } finally {
        proc.kill('SIGKILL');
        await exit;
      }
      companyOwnership(dir, 'exclusive').close();
    }
    for (const readonly of [true, false]) {
      const db = new Db(file, { readonly });
      try {
        assert.deepEqual(await once(start('probe'), 'exit'), [42, null], 'exclusive lease conflicts with an open database');
        if (!windows) assert.deepEqual(await once(start('attempt'), 'exit'), [42, null], 'ownership conflict');
        assert.deepEqual(readFileSync(file), original);
        assert.equal(readdirSync(dir).some(name => name.startsWith('before-')), false);
        assert.equal(dataSchema(dir), 113);
      } finally { db.close(); }
    }

    const companies = { first: dir, dir: path.join(root, 'more') };
    mkdirSync(companies.dir);
    const accounts = path.join(companies.dir, 'logins');
    const app = { companies, dataDir: path.join(companies.dir, 'company-2') };
    const account = { id: 'a', provider: 'codex', auth: 'cli', home: syncedCopy(app, 'codex', 'a') } as const;
    const cleanup = () => droppedLoginFiles(app, accounts, account, []);
    assert.ok(cleanup().length);
    {
      using leases = new DisposableStack();
      assert.ok(droppedLoginFiles(app, accounts, account, [], leases).length);
      assert.deepEqual(await once(start('probe'), 'exit'), [42, null], 'cleanup holds the lease until deletion finishes');
      if (!windows) assert.deepEqual(await once(start('attempt'), 'exit'), [42, null], 'cleanup excludes replacement');
    }
    assert.equal(upgradePending(file), true);

    async function assertArrivalsBlocked() {
      assert.throws(() => companyOwnership(dir, 'exclusive'), conflict);
      assert.throws(() => new Db(file, { readonly: true }), conflict);
      assert.throws(() => new Db(file), conflict);
      assert.throws(() => openDatabase({ file, dataDir: dir, version: 'test' }), conflict);
      assert.equal(dataSchema(dir), undefined);
      assert.equal(readSchema(file), undefined);
      assert.equal(upgradePending(file), false);
      assert.deepEqual(cleanup(), []);
      await assertStartupBlocked(dir);
      assert.throws(() => OldDb.open(dir, root), conflict);
    }

    // No replacement call or intent file participates in this exclusion.
    assert.deepEqual(await once(start('probe'), 'exit'), [0, null]);
    const holder = start('exclusive');
    const released = once(holder, 'exit');
    try {
      await waitFor(holder, 'exclusive');
      await assertArrivalsBlocked();
      writeFileSync(path.join(dir, 'exclusive'), '');
      assert.deepEqual(await released, [0, null]);
    } finally {
      if (holder.exitCode === null && !holder.signalCode) holder.kill('SIGKILL');
      await released;
    }
    assert.equal(dataSchema(dir), 113);
    assert.deepEqual(readFileSync(file), original);
    assert.ok(cleanup().length);
    for (const readonly of [true, false]) new Db(file, { readonly }).close();
    if (windows) {
      if (entry === 'restore') writePendingRestore(dir, backup);
      const check = unchanged(root);
      assert.deepEqual(await once(start('refuse'), 'exit'), [0, null]);
      check();
      assert.deepEqual(await once(start('veto'), 'exit'), [0, null]);
      check();
      return;
    }

    for (const crash of [true, false]) {
      const proc = start('pause');
      const exit = once(proc, 'exit');
      try {
        for (const stage of ['validation', 'moved', 'promoted']) {
          await waitFor(proc, stage);
          assert.equal(existsSync(file), stage !== 'moved');
          if (entry === 'restore') assert.throws(() => companyOwnership(backup, 'shared'), conflict);
          await assertArrivalsBlocked();
          if (crash) {
            proc.kill('SIGKILL');
            break;
          }
          writeFileSync(path.join(dir, stage), '');
        }
        const [code] = await exit;
        if (crash) {
          assert.notEqual(code, 0);
          assert.equal(dataSchema(dir), 113);
          assert.deepEqual(readFileSync(file), original);
        } else {
          assert.equal(code, 0);
          assert.ok(existsSync(path.join(dir, 'done')));
          assert.equal(dataSchema(dir), 114);
          assert.ok(cleanup().length);
        }
      } finally {
        if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGKILL');
        await exit;
      }
    }
  });
}

// Simulate a request left by an earlier client without enabling staging.
function writePendingRestore(dir: string, folder: string) {
  writeFileSync(path.join(dir, RESTORE_MARKER), JSON.stringify({ format: 'workforce-restore', version: 1, path: folder, stagedAt: 1 }), { flag: 'wx' });
}

// Capture a real uncheckpointed transaction. A bare main file lacks the
// committed row, so reopening without its WAL would silently lose work.
function snapshot(root: string, dir: string, schema: number) {
  const source = path.join(root, 'fixture.db');
  const db = new Db(source);
  try {
    db.exec(`CREATE TABLE meta(key, value); INSERT INTO meta VALUES('schema', ${schema});
      CREATE TABLE accounts(auth, home, provider, detected); PRAGMA wal_checkpoint(TRUNCATE);
      INSERT INTO accounts(auth, home) VALUES('cli', 'committed in WAL');`);
    for (const suffix of ['', '-wal', '-shm']) copyFileSync(source + suffix, path.join(dir, 'workforce.db' + suffix));
  } finally { db.close(); }
}

for (const entry of ['repair', 'restore', 'fresh', 'bring', 'aside']) {
  const stages = entry === 'aside' ? ['moved'] : ['moved', 'promoted'];
  for (const stage of ['refuse', ...stages]) {
    const title = stage === 'refuse' ? `${entry} default refusal preserves the login, markers and original WAL`
      : windows ? `${entry} killed after ${stage} — Windows veto prevents the move, no kill`
      : `${entry} killed after ${stage} refuses restart and preserves the login and original WAL`;
    test(title, async t => {
      const root = mkdtempSync(path.join(os.tmpdir(), 'wf-interrupt-'));
      t.after(() => rmSync(root, { recursive: true, force: true }));
      const more = path.join(root, 'companies');
      const dir = path.join(more, 'second');
      const first = path.join(root, 'first');
      const home = syncedCopy({ companies: { first, dir: more }, dataDir: first }, 'codex', 'a');
      mkdirSync(home, { recursive: true });
      writeFileSync(path.join(home, 'auth.json'), 'keep');
      mkdirSync(dir);
      snapshot(root, dir, entry === 'aside' ? 90 : 113);
      const old = ['', '-wal', '-shm'].map(suffix => readFileSync(path.join(dir, 'workforce.db' + suffix)));
      const incoming = path.join(more, 'Old');
      if (entry === 'repair') {
        const backup = path.join(dir, 'backups', 'pre-upgrade');
        mkdirSync(backup, { recursive: true });
        copyFileSync(path.join(root, 'fixture.db'), path.join(backup, 'copy.db'));
        writeFileSync(path.join(backup, 'copy.json'), JSON.stringify({ id: 'copy', appVersion: 'test', schema: 113, createdAt: 1 }));
      } else if (entry === 'restore' || entry === 'bring') {
        mkdirSync(incoming);
        copyFileSync(path.join(root, 'fixture.db'), path.join(incoming, 'workforce.db'));
        if (entry === 'restore') {
          writeFileSync(path.join(incoming, 'manifest.json'), JSON.stringify({ format: 'workforce-backup', createdAt: 1 }));
          if (stage === 'refuse' || windows) writePendingRestore(dir, incoming);
          else stageRestore(dir, incoming, 1);
        } else {
          writeFileSync(path.join(dir, 'old-profile.json'), JSON.stringify({ path: incoming, at: 1, reason: 'older_schema' }));
        }
      }
      const run = (folder: string, mode: string) => once(spawn(process.execPath, [child, folder, entry, mode], { timeout: 15000, stdio: 'inherit' }), 'exit');
      if (stage === 'refuse' || windows) {
        // The first schema peek can rebuild the copied SHM index.
        if (entry === 'aside') assert.equal(readSchema(path.join(dir, 'workforce.db')), 90);
        if (entry === 'repair') {
          const repair = { code: 'migration_failed', version: 'test', at: 1 };
          writeFileSync(path.join(dir, 'boot.json'), JSON.stringify({ phase: 'repair', attempts: 1, version: 'test', at: 1, repair }));
        }
        // Also preserve an earlier completion record if one already exists.
        if (stage === 'promoted') writeFileSync(path.join(dir, 'restore-result.json'), JSON.stringify({ ok: true, at: 1, from: 'previous' }));
        if (entry === 'fresh' || entry === 'bring') {
          writeFileSync(path.join(dir, `.repair-fresh-${requestToken}.json`),
            JSON.stringify({ version: 'test', at: Date.now(), restore: entry === 'bring', appSchema: 114 }));
        }
        const check = unchanged(more);
        assert.deepEqual(await run(dir, stage === 'refuse' ? 'refuse' : 'veto'), [0, null]);
        assert.deepEqual(readFileSync(path.join(dir, 'workforce.db')), old[0]);
        assert.deepEqual(readFileSync(path.join(dir, 'workforce.db-wal')), old[1]);
        check();
        return;
      }
      const [, signal] = await run(dir, 'kill-' + stage);
      assert.equal(signal, 'SIGKILL');
      assert.equal(readFileSync(path.join(more, 'interrupted'), 'utf8'), stage);
      const alias = path.join(root, 'alias');
      symlinkSync(more, alias, 'junction');
      await assertStartupBlocked(path.join(alias, 'second'));
      assert.deepEqual(await run(path.join(alias, 'second'), 'restart'), [0, null]);
      const folderSwap = !['repair', 'restore'].includes(entry);
      const saved = folderSwap ? path.join(more, readdirSync(more).find(name => name.startsWith('second-old-'))!)
        : path.join(dir, readdirSync(dir).find(name => name.startsWith('before-'))!);
      assert.equal(existsSync(path.join(dir, 'workforce.db')), stage === 'promoted' && entry !== 'fresh');
      const recovered = path.join(root, 'reconstructed');
      mkdirSync(recovered);
      for (const [i, suffix] of ['', '-wal', '-shm'].entries()) {
        const folder = !folderSwap && stage === 'moved' && suffix ? dir : saved;
        const bytes = readFileSync(path.join(folder, 'workforce.db' + suffix));
        writeFileSync(path.join(recovered, 'workforce.db' + suffix), bytes);
        // A read-only schema peek can update the rebuildable WAL index.
        if (suffix === '-shm' && folderSwap) assert.equal(bytes.length, old[i].length);
        else assert.deepEqual(bytes, old[i]);
      }
      const check = new Db(path.join(recovered, 'workforce.db'));
      try { assert.equal(check.get('SELECT home FROM accounts')?.home, 'committed in WAL'); }
      finally { check.close(); }
      if (!folderSwap) assert.throws(() => new Db(path.join(saved, 'workforce.db')), conflict);
    });
  }
}

test('preexisting synthetic intent blocks startup and login cleanup through a junction without an interrupted replacement', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-intent-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const more = path.join(root, 'companies');
  const dir = path.join(more, 'second');
  const first = path.join(root, 'first');
  const home = syncedCopy({ companies: { first, dir: more }, dataDir: first }, 'codex', 'a');
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, 'auth.json'), 'keep');
  mkdirSync(dir);
  snapshot(root, dir, 113);
  const alias = path.join(root, 'alias');
  symlinkSync(more, alias, 'junction');
  const target = path.join(alias, 'second');
  assert.ok(droppedLoginFiles({ companies: { first: path.join(root, 'first'), dir: alias }, dataDir: path.join(root, 'first') },
    path.join(alias, 'logins'), { id: 'a', provider: 'codex', auth: 'cli', home: path.join(alias, 'logins', 'codex', 'a') }, []).length);
  writeFileSync(path.join(more, '.second' + REPLACING), JSON.stringify({ dir, destination: path.join(more, 'second-old'), files: readdirSync(dir) }));
  const check = unchanged(more);
  await assertStartupBlocked(target);
  assert.deepEqual(await once(spawn(process.execPath, [child, target, 'aside', 'restart'], { timeout: 15000, stdio: 'inherit' }), 'exit'), [0, null]);
  check();
});

test('directory aliases share ownership, file aliases and orphan sidecars fail closed', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-alias-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'company');
  mkdirSync(dir);
  const file = path.join(dir, 'workforce.db');
  const alias = path.join(root, 'alias');
  symlinkSync(dir, alias, 'junction');
  const db = new Db(path.join(alias, 'workforce.db'));
  assert.throws(() => companyOwnership(dir, 'exclusive'), conflict);
  db.close();
  const other = path.join(root, 'other.db');
  linkSync(file, other);
  assert.throws(() => new Db(other), conflict);
  assert.throws(() => new Db(file), conflict);
  unlinkSync(other);
  if (process.platform !== 'win32') {
    symlinkSync(file, other);
    assert.throws(() => new Db(other), conflict);
    unlinkSync(other);
  }
  unlinkSync(file);
  for (const suffix of ['-wal', '-shm', '-journal']) {
    writeFileSync(file + suffix, 'orphan');
    assert.throws(() => new Db(file), conflict);
    assert.equal(existsSync(file), false);
    unlinkSync(file + suffix);
  }
});

test('even a torn intent blocks startup before cleanup, directory creation or a new database', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-torn-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'company');
  const marker = path.join(root, '.company' + REPLACING);
  writeFileSync(marker, '');
  await assertStartupBlocked(dir);
  assert.equal(existsSync(dir), false);
  const temp = path.join(dir, 'tmp', 'browser-import');
  mkdirSync(temp, { recursive: true });
  writeFileSync(path.join(temp, 'sentinel'), 'keep');
  writeFileSync(marker, '{"dir":');
  await assertStartupBlocked(dir);
  assert.equal(readFileSync(path.join(temp, 'sentinel'), 'utf8'), 'keep');
  assert.deepEqual(readdirSync(dir), ['tmp']);
  assert.equal(readFileSync(marker, 'utf8'), '{"dir":');
});

test('linked sidecars and lock aliases cannot redirect ownership', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-links-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'company');
  mkdirSync(dir);
  const external = path.join(root, 'external');
  writeFileSync(external, 'untouched');
  const db = path.join(dir, 'workforce.db');
  writeFileSync(db, '');
  linkSync(external, path.join(root, '.other.workforce-lock'));
  assert.throws(() => companyOwnership(path.join(root, 'other'), 'exclusive'), conflict);
  for (const target of [db + '-wal', db + '-journal', db + '-shm']) {
    linkSync(external, target);
    assert.throws(() => new Db(db), conflict);
    unlinkSync(target);
  }
  assert.equal(readFileSync(external, 'utf8'), 'untouched');
});
