// Pause real replacement calls at filesystem boundaries, without production test hooks.
import './synthetic-replacement.ts';
import assert from 'node:assert/strict';
import { applyFreshStart, moveAsideOldProfile, stageBringBack, stageFreshStart } from '../../../src/main/old-profile.ts';
import { openDatabase, upgradePending } from '../../../src/runtime/db/upgrade.ts';
import { readSchema } from '../../../src/host/aside-profile.ts';
import { OldDb } from '../../../src/runtime/old-data/read-db.ts';
import { dataSchema } from '../../../src/runtime/repair/diagnostics.ts';
import { droppedLoginFiles, removeLoginFiles } from '../../../src/runtime/devices/sync/login-cleanup.ts';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { applyPendingRestore } from '../../../src/runtime/portability/restore.ts';
import { BootJournal } from '../../../src/runtime/repair/journal.ts';
import { RepairService } from '../../../src/runtime/repair/service.ts';

const [dir, entry, mode] = process.argv.slice(2);
const live = path.join(dir, 'workforce.db');
const canonicalLive = fs.existsSync(dir) ? path.join(fs.realpathSync.native(dir), 'workforce.db') : live;
const manifest = entry === 'restore' ? 'manifest.json' : 'copy.json';
const seen = new Set();
function pause(stage) {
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
if (mode === 'restart') {
  const conflict = { code: 'conflict' };
  const more = path.dirname(dir);
  const first = path.join(path.dirname(more), 'first');
  const app = { companies: { first, dir: more }, dataDir: first };
  const accounts = path.join(more, 'logins');
  const account = { id: 'a', provider: 'codex', auth: 'cli', home: path.join(accounts, 'codex', 'a') };
  using leases = new DisposableStack();
  await removeLoginFiles(droppedLoginFiles(app, accounts, account, [], leases));
  assert.equal(fs.readFileSync(path.join(account.home, 'auth.json'), 'utf8'), 'keep');
  assert.equal(moveAsideOldProfile(profile).kind, 'held');
  assert.equal(readSchema(live), undefined);
  assert.equal(dataSchema(dir), undefined);
  assert.equal(upgradePending(live), false);
  assert.throws(() => OldDb.open(dir, more), conflict);
  assert.throws(() => new Db(live, { readonly: true }), conflict);
  assert.throws(() => new Db(live), conflict);
  assert.throws(() => openDatabase({ ...profile, file: live }), conflict);
  if (entry === 'restore') assert.throws(() => applyPendingRestore(dir, console), conflict);
} else try {
  if (entry === 'fresh' || entry === 'bring') {
    const token = entry === 'fresh' ? stageFreshStart(dir, 'test', 113) : stageBringBack(dir, 'test', 114);
    applyFreshStart(profile, token);
  } else if (entry === 'aside') {
    moveAsideOldProfile(profile);
  } else if (mode === 'reader' || mode === 'writer') {
    const db = new Db(live, { readonly: mode === 'reader' });
    pause(mode);
    db.close();
  } else if (entry === 'restore') {
    if (!applyPendingRestore(dir, console)) throw new Error('Restore failed');
  } else {
    await new RepairService({
      dataDir: dir, journal: new BootJournal({ dataDir: dir }), version: 'test',
      problem: { code: 'migration_failed', version: 'test', at: 1 },
      host: { restart: async () => {} },
    }).restore('copy');
  }
  fs.writeFileSync(path.join(dir, 'done'), '');
} catch (error) {
  if (error.code !== 'conflict') throw error;
  process.exitCode = 42;
}
