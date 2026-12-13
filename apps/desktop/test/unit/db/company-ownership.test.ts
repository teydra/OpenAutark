import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { companyOwnership } from '../../../src/host/company-ownership.ts';
import { spawn } from '../../../src/host/child-process.ts';
import { readSchema } from '../../../src/host/aside-profile.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { openDatabase, upgradePending } from '../../../src/runtime/db/upgrade.ts';
import { droppedLoginFiles } from '../../../src/runtime/devices/sync/login-cleanup.ts';
import { OldDb } from '../../../src/runtime/old-data/read-db.ts';
import { stageRestore } from '../../../src/runtime/portability/restore.ts';
import { dataSchema } from '../../../src/runtime/repair/diagnostics.ts';

const child = fileURLToPath(new URL('./ownership-child.mjs', import.meta.url));
const conflict = { code: 'conflict' };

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
    if (entry === 'restore') {
      writeFileSync(path.join(backup, 'manifest.json'), JSON.stringify({ format: 'workforce-backup', createdAt: 1 }));
      stageRestore(dir, backup, 1);
    } else {
      writeFileSync(path.join(backup, 'copy.json'), JSON.stringify({ id: 'copy', appVersion: 'test', schema: 114, createdAt: 1 }));
    }
    const original = readFileSync(file);
    const args = [child, dir, entry];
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
        assert.deepEqual(await once(start('attempt'), 'exit'), [42, null], 'ownership conflict');
        assert.deepEqual(readFileSync(file), original);
        assert.equal(readdirSync(dir).some(name => name.startsWith('before-')), false);
        assert.equal(dataSchema(dir), 113);
      } finally { db.close(); }
    }

    const companies = { first: dir, dir: path.join(root, 'more') };
    const accounts = path.join(companies.dir, 'logins');
    const app = { companies, dataDir: path.join(companies.dir, 'company-2') };
    const account = { id: 'a', provider: 'codex', auth: 'cli', home: path.join(accounts, 'codex', 'a') } as const;
    const cleanup = () => droppedLoginFiles(app, accounts, account, []);
    assert.ok(cleanup().length);
    assert.equal(upgradePending(file), true);

    for (const crash of [true, false]) {
      const proc = start('pause');
      const exit = once(proc, 'exit');
      try {
        for (const stage of ['validation', 'moved', 'promoted']) {
          await waitFor(proc, stage);
          assert.equal(existsSync(file), stage !== 'moved');
          assert.throws(() => new Db(file, { readonly: true }), conflict);
          assert.throws(() => openDatabase({ file, dataDir: dir, version: 'test' }), conflict);
          assert.equal(dataSchema(dir), undefined);
          assert.equal(readSchema(file), undefined);
          assert.equal(upgradePending(file), false);
          assert.deepEqual(cleanup(), []);
          if (stage !== 'moved') assert.throws(() => OldDb.open(dir, root), conflict);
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
