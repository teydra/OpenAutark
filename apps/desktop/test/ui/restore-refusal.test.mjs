import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import electron from 'electron';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';

test('closed restore refusal exits on dismissal and refuses the unchanged request again', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'restore-refusal-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const profile = path.join(root, 'company');
  const backup = path.join(profile, 'backups', 'snapshot');
  mkdirSync(backup, { recursive: true });
  const file = path.join(profile, 'workforce.db');
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE meta(key, value); INSERT INTO meta VALUES('schema',90)");
  db.close();
  copyFileSync(file, path.join(backup, 'workforce.db'));
  writeFileSync(path.join(backup, 'manifest.json'), JSON.stringify({ format: 'workforce-backup', version: 3, createdAt: 1, schemaVersion: 90 }));
  const marker = path.join(profile, 'restore-from.json');
  writeFileSync(marker, JSON.stringify({ format: 'workforce-restore', version: 1, path: backup, stagedAt: 2 }));
  const files = [file, marker, path.join(backup, 'workforce.db'), path.join(backup, 'manifest.json')];
  const snapshot = () => files.map(name => readFileSync(name));
  const before = snapshot();

  for (const args of [[], ['--close-window']]) {
    const child = spawnSync(electron, [path.join(import.meta.dirname, 'lib/restore-refusal.cjs'), ...args], {
      env: testNetworkEnv(profile), timeout: 20_000, killSignal: 'SIGKILL', encoding: 'utf8',
    });
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(readdirSync(profile).filter(name => /^(workforce\.db|restore-|before-|boot\.json|run-state\.json)/.test(name)).sort(),
      ['restore-from.json', 'workforce.db']);
    assert.ok(!readdirSync(root).includes('.company.workforce-replacing'));
    assert.ifError(child.error);
    assert.equal(child.status, 1, child.stderr);
    assert.match(child.stdout, /Startup window: Could not start\s+Replacement disabled until exclusive access by all clients is verified\./);
  }
});
