// Pause real replacement calls at filesystem boundaries, without production test hooks.
import assert from 'node:assert/strict';
import { companyOwnership, replacementEnabled, replacementPolicy, startupOwnership } from '../../../src/host/company-ownership.ts';
import { disabled } from './replacement-refusal.ts';
import { openDatabase, upgradePending } from '../../../src/runtime/db/upgrade.ts';
import { droppedLoginFiles, removeLoginFiles } from '../../../src/runtime/devices/sync/login-cleanup.ts';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { applyPendingRestore, stagedRestore, stageRestore } from '../../../src/runtime/portability/restore.ts';

const [dir, entry, mode] = process.argv.slice(2);
const refusal = mode === 'refuse' || mode === 'veto';
if (['veto', 'attempt', 'pause', 'restart'].includes(mode) || mode.startsWith('kill-')) await import('./synthetic-replacement.ts');
const live = path.join(dir, 'workforce.db');
const canonicalLive = fs.existsSync(dir) ? path.join(fs.realpathSync.native(dir), 'workforce.db') : live;
const manifest = entry === 'restore' ? 'manifest.json' : 'copy.json';
const seen = new Set();
function pause(stage) {
  if (refusal) assert.fail('Unexpected replacement boundary: ' + stage);
  if (mode.startsWith('kill-')) {
    if (mode === 'kill-' + stage) {
      fs.writeFileSync(path.join(path.dirname(dir), 'interrupted'), stage);
      process.kill(process.pid, 'SIGKILL');
    }
    return;
  }
  if (mode === 'attempt' || seen.has(stage)) return;
  seen.add(stage);
  fs.writeFileSync(path.join(dir, stage + '.ready'), '');
  const end = Date.now() + 15000;
  while (!fs.existsSync(path.join(dir, stage))) {
    if (Date.now() > end) throw new Error('Parent did not resume ' + stage);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}
const { readFileSync, renameSync } = fs;
fs.readFileSync = (file, ...args) => {
  if (path.basename(String(file)) === manifest) pause('validation');
  return readFileSync(file, ...args);
};
fs.renameSync = (from, to) => {
  renameSync(from, to);
  if (from === live || from === canonicalLive || from === dir) pause('moved');
  if (to === dir) pause('promoted');
};
for (const method of ['copyFileSync', 'cpSync']) {
  const copy = fs[method];
  fs[method] = (from, to, ...args) => {
    copy(from, to, ...args);
    if (to === live || to === canonicalLive) pause('promoted');
  };
}
syncBuiltinESMExports();

const profile = { dataDir: dir, version: 'test' };
// Restore is the one replacing entry left (repair restore and old-profile moves were removed, D2 20.12.2026); 'none'
// runs only the start and login checks (no restore staged).
assert.ok(entry === 'restore' || (entry === 'none' && mode === 'restart'));
function readSchema(file) {
  try {
    using db = new Db(file, { readonly: true });
    return Number(db.get("SELECT value FROM meta WHERE key='schema'")?.value) || undefined;
  } catch (error) {
    if (error.code === 'conflict') return undefined;
    throw error;
  }
}
if (refusal) {
  if (mode === 'veto') assert.equal(process.platform, 'win32');
  assert.equal(replacementPolicy.verified(), mode === 'veto');
  assert.equal(replacementEnabled(), false);
  companyOwnership(dir, 'exclusive').close();
  const pending = stagedRestore(dir);
  assert.ok(pending && fs.existsSync(path.join(pending.path, 'workforce.db')));
  assert.throws(() => stageRestore(dir, pending.path, 2), disabled);
  assert.throws(() => startupOwnership(dir), disabled);
  assert.throws(() => applyPendingRestore(dir, console), disabled);
} else if (mode === 'restart') {
  const conflict = { code: 'conflict' };
  const more = path.dirname(dir);
  const first = path.join(path.dirname(more), 'first');
  const app = { companies: { first, dir: more }, dataDir: first };
  const accounts = path.join(more, 'logins');
  const account = { id: 'a', provider: 'codex', auth: 'cli', home: path.join(accounts, 'codex', 'a') };
  using leases = new DisposableStack();
  await removeLoginFiles(droppedLoginFiles(app, accounts, account, [], leases));
  assert.equal(fs.readFileSync(path.join(account.home, 'auth.json'), 'utf8'), 'keep');
  assert.equal(readSchema(live), undefined);
  assert.equal(upgradePending(live), false);
  assert.throws(() => new Db(live, { readonly: true }), conflict);
  assert.throws(() => new Db(live), conflict);
  assert.throws(() => openDatabase({ ...profile, file: live }), conflict);
  if (entry === 'restore') assert.throws(() => applyPendingRestore(dir, console), conflict);
} else try {
  if (mode === 'exclusive' || mode === 'probe') {
    using lease = companyOwnership(dir, 'exclusive');
    if (mode === 'exclusive') pause(mode);
  } else if (mode === 'reader' || mode === 'writer') {
    const db = new Db(live, { readonly: mode === 'reader' });
    pause(mode);
    db.close();
  } else if (!applyPendingRestore(dir, console)) throw new Error('Restore failed');
  if (mode === 'pause' || mode.startsWith('kill-')) fs.writeFileSync(path.join(dir, 'done'), '');
} catch (error) {
  if (error.code !== 'conflict' || disabled.message.test(error.message)) throw error;
  process.exitCode = 42;
}
