import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { interruptWriter } from './interrupted-sqlite.ts';

test('promotion cannot strand a hot journal on process exit', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-promotion-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const live = path.join(dir, 'live.db');
  const staged = path.join(dir, 'staged.db');
  const previous = path.join(dir, 'previous.db');
  const db = new DatabaseSync(staged);
  try { db.exec('CREATE TABLE replacement(id INTEGER)'); }
  finally { db.close(); }
  const recover = interruptWriter(live, 'DELETE');

  // Bypass both callers' preflight checks. Interrupt immediately after any
  // sidecar move, before an exception handler could put the journal back.
  const moduleUrl = new URL('../../../src/runtime/db/restore-copy.ts', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const [url, staged, live, previous] = process.argv.slice(1);
    const rename = fs.renameSync;
    fs.renameSync = (src, dst) => {
      rename(src, dst);
      if (src === live + '-journal') process.exit(79);
    };
    syncBuiltinESMExports();
    const { promoteSnapshot } = await import(url);
    try { promoteSnapshot(staged, live, previous); }
    catch (error) {
      if (error.code !== 'conflict') throw error;
      process.exit(80);
    }
  `, moduleUrl, staged, live, previous], { encoding: 'utf8', timeout: 15_000 });
  recover();
  assert.equal(result.status, 80, result.error?.message ?? result.stderr);
  assert.equal(existsSync(previous), false);
  assert.equal(existsSync(staged), true);
});
