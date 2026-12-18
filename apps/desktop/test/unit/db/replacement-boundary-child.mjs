// One synthetic operation or one independent restart. No hooks in shipped code.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership, REPLACING, RESTORE_MARKER, startupOwnership } from '../../../src/host/company-ownership.ts';
import { applyFreshStart, moveAsideOldProfile, stageBringBack, stageFreshStart } from '../../../src/main/old-profile.ts';
import { droppedLoginFiles, removeLoginFiles } from '../../../src/runtime/devices/sync/login-cleanup.ts';
import { applyPendingRestore, restoreStatusOf, stageRestore } from '../../../src/runtime/portability/restore.ts';
import { BootJournal } from '../../../src/runtime/repair/journal.ts';
import { RepairService } from '../../../src/runtime/repair/service.ts';
import { OLD_PROFILE_FILE } from '../../../src/shared/model/old-profile.ts';
import { syncedCopy } from '../accounts/synced-copy.ts';

const [scenario, mode, index, state, publication] = process.argv.slice(2);
const [action, rollback] = scenario.split('-');
const root = process.cwd();
assert.match(path.basename(root), /^wf-boundary-\w{6}$/);
assert.equal(process.platform, 'linux');
const dataDir = path.join(root, 'first');
const more = path.join(root, 'more');
const accounts = path.join(more, 'logins');
const app = { companies: { first: dataDir, dir: more }, dataDir: path.join(more, 'company-2') };
const home = id => path.join(accounts, 'codex', id);
const login = id => path.join(home(id), 'auth.json');
const dbFile = dir => path.join(dir, 'workforce.db');
const incoming = path.join(root, 'incoming');
const workspace = path.join(dataDir, 'workspace');
const skills = ['skills/shared', 'agents/a/skills/own'];
const restore = action === 'restore' || action === 'import';
const repair = action === 'repair' || action === 'journal';
const problem = { code: 'migration_failed', version: 'test', at: 1 };
const pinned = { version: 'test', attempts: 1, phase: 'repair', at: 1, repair: problem };
const profile = { dataDir, version: 'test', now: () => 1000 };
if (rollback) {
  // Exercise the existing unchanged/rollback branches, including the parent
  // sync after moving the original back into place.
  let calls = 0;
  profile.rename = (from, to) => {
    if (++calls === (action === 'aside' ? 1 : 2)) throw Object.assign(new Error('rename failed'), { code: 'EIO' });
    fs.renameSync(from, to);
  };
}
const read = file => fs.readFileSync(file, 'utf8');
function put(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

// Freeze a committed WAL before last-close checkpoint. Both the generation and
// the account that protects a login are missing from the main file alone.
function seed(file, generation, journal = 'WAL') {
  const tmp = path.join(root, generation + '.seed');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  using db = new DatabaseSync(tmp);
  db.exec(`PRAGMA journal_mode=${journal};
    CREATE TABLE meta(key PRIMARY KEY,value);
    CREATE TABLE accounts(auth,home,provider,detected);
    CREATE TABLE kv(ns,key,value,updated_at);
    CREATE TABLE secrets(id,cipher);
    CREATE TABLE devices(id,name,kind,role,fingerprint,public_key,addresses,caps,status,self,paired_at,last_seen_at,revoked_at);
    CREATE TABLE push_subscriptions(endpoint);
    PRAGMA wal_checkpoint(TRUNCATE);
    BEGIN;
    INSERT INTO meta VALUES('schema', ${action === 'aside' ? 90 : 113});`);
  db.prepare("INSERT INTO meta VALUES('generation',?)").run(generation);
  db.prepare("INSERT INTO accounts(auth,home) VALUES('cli',?)").run(home('used'));
  db.prepare("INSERT INTO kv VALUES('device','identity',?,1)").run(generation);
  db.exec('COMMIT');
  const suffixes = journal === 'WAL' ? ['', '-wal', '-shm'] : journal === 'PERSIST' ? ['', '-journal'] : [''];
  for (const suffix of suffixes) {
    fs.copyFileSync(tmp + suffix, file + suffix);
    fs.copyFileSync(tmp + suffix, path.join(root, generation + '.expected' + suffix));
  }
}

function setup() {
  fs.mkdirSync(dataDir);
  for (const id of ['used', 'unused']) {
    syncedCopy(app, 'codex', id);
    put(login(id), 'keep');
  }
  if (action !== 'import') {
    seed(dbFile(dataDir), 'old', action === 'journal' ? 'PERSIST' : 'WAL');
    for (const name of skills) put(path.join(workspace, name), 'old');
    put(path.join(dataDir, 'settings.json'), '"old"');
  }
  if (restore || action === 'bring') {
    seed(dbFile(incoming), 'new');
    put(path.join(incoming, 'settings.json'), '"new"');
    const names = restore ? ['workspace-skills/shared', 'workspace-agent-skills/a/own'] : skills.map(name => 'workspace/' + name);
    for (const name of names) put(path.join(incoming, name), 'new');
    if (restore) {
      put(path.join(incoming, 'manifest.json'), JSON.stringify({ format: 'workforce-backup', createdAt: 1 }));
      stageRestore(dataDir, incoming, 1);
    } else {
      put(path.join(dataDir, OLD_PROFILE_FILE), JSON.stringify({ path: incoming, at: 1, reason: 'older_schema' }));
      return stageBringBack(dataDir, 'test', 114);
    }
  } else if (repair) {
    const dir = path.join(dataDir, 'backups/pre-upgrade');
    seed(path.join(dir, 'copy.db'), 'new', 'DELETE');
    put(path.join(dir, 'copy.json'), JSON.stringify({ id: 'copy', appVersion: 'test', schema: 113, createdAt: 1 }));
    put(path.join(dataDir, 'boot.json'), JSON.stringify(pinned));
  } else if (action === 'fresh') return stageFreshStart(dataDir, 'test', 113);
}

let count = 0;
let injected = false;
function boundary(op, file) {
  const name = path.relative(root, file).replace(/\.autark-fresh-[^/]+/, '.fresh')
    .replace(/\.repair-fresh-[^/]+/, '.request');
  fs.writeSync(1, op + ' ' + (name || '.') + '\n');
  if (++count !== Number(index)) return;
  if (mode === 'kill') process.kill(process.pid, 'SIGKILL');
  assert.equal(mode, 'error');
  injected = true;
  throw Object.assign(new Error('replacement fault'), { code: 'EIO' });
}

function instrument() {
  const { openSync, fsyncSync } = fs;
  const paths = new Map();
  fs.openSync = (file, ...args) => {
    const fd = openSync(file, ...args);
    paths.set(fd, file);
    return fd;
  };
  fs.fsyncSync = fd => {
    const op = fs.fstatSync(fd).isDirectory() ? 'directory' : 'file';
    if (mode === 'error') boundary(op, paths.get(fd));
    fsyncSync(fd);
    if (mode !== 'error') boundary(op, paths.get(fd));
  };
  // Include flushed intent writes, each move/copy, note publication and unlinks.
  for (const key of ['writeFileSync', 'renameSync', 'copyFileSync', 'cpSync', 'unlinkSync', 'mkdirSync', 'mkdtempSync', 'rmdirSync']) {
    const original = fs[key];
    fs[key] = (...args) => {
      const target = key === 'renameSync' || key === 'copyFileSync' || key === 'cpSync' ? args[1] : args[0];
      if (mode === 'error' && count + 1 === Number(index) && ['renameSync', 'unlinkSync'].includes(key)) {
        boundary(key, target);
      }
      const result = original(...args);
      boundary(key, target);
      return result;
    };
  }
  syncBuiltinESMExports();
}

async function run() {
  const token = setup();
  instrument();
  let reported = false;
  let success = false;
  let restarted = false;
  const log = { info() { reported = true; }, error() {} };
  try {
    if (restore) success = applyPendingRestore(dataDir, log, { workspace, now: 1000 });
    else if (repair) {
      const service = new RepairService({
        ...profile, journal: new BootJournal(profile), log, problem,
        host: { restart: async () => { restarted = true; } },
      });
      const result = await service.restore('copy');
      success = result.ok;
    } else {
      const result = action === 'aside' ? moveAsideOldProfile(profile) : applyFreshStart(profile, token);
      success = result.kind === 'moved';
    }
  } catch (error) {
    if (!injected || !['EIO', 'conflict'].includes(error.code)) throw error;
  }
  assert.equal(injected, mode === 'error');
  assert.equal(success, mode === 'trace' && !rollback);
  assert.equal(reported, success && (restore || repair));
  assert.equal(restarted, repair && mode === 'trace');
}

function checkDatabase(dir, expected) {
  const file = dbFile(dir);
  // Restore may checkpoint both WALs when carrying over the machine identity.
  const unchanged = expected === 'old' ? state === 'old' || !restore : action === 'bring';
  if (unchanged) {
    const original = path.join(root, expected + '.expected');
    for (const suffix of ['', '-wal', '-journal']) {
      assert.equal(fs.existsSync(file + suffix), fs.existsSync(original + suffix));
      if (fs.existsSync(original + suffix)) assert.ok(fs.readFileSync(file + suffix).equals(fs.readFileSync(original + suffix)));
    }
  }
  const wal = unchanged && action !== 'journal';
  if (wal) {
    assert.ok(fs.statSync(file + '-wal').size > 32);
    assert.ok(fs.statSync(file + '-shm').size > 0);
  }

  using db = new DatabaseSync(file, { readOnly: true });
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(db.prepare("SELECT value FROM meta WHERE key='generation'").get().value, expected);
  assert.equal(db.prepare('SELECT home FROM accounts').get().home, home('used'));
  assert.equal(db.prepare('SELECT value FROM kv').get()?.value,
    expected === 'new' && restore ? (action === 'import' ? undefined : 'old') : expected);
}

function checkWorkspace(dir, expected) {
  assert.equal(JSON.parse(read(path.join(dir, 'settings.json'))), expected);
  for (const name of skills) assert.equal(read(path.join(dir, 'workspace', name)), expected);
}

// A refused restart must leave even a split set untouched. Include the
// workspace, incoming profile, requests, saved files and both login homes.
function snapshot() {
  const hash = createHash('sha256');
  for (const name of fs.readdirSync(root, { recursive: true }).sort()) {
    // SQLite can recover the separate lease journal on the first lock attempt.
    if (name.endsWith('.trace') || name === '.first.workforce-lock-journal') continue;
    hash.update(name);
    const file = path.join(root, name);
    if (fs.statSync(file).isFile()) hash.update(fs.readFileSync(file));
  }
  return hash.digest('hex');
}

async function restart() {
  const marked = fs.existsSync(path.join(root, '.first' + REPLACING));
  assert.equal(marked, state === 'refused');
  const before = marked && snapshot();
  const result = restoreStatusOf(dataDir, false);
  if (marked) {
    assert.throws(() => startupOwnership(dataDir), { code: 'conflict' });
    assert.throws(() => companyOwnership(dataDir, 'exclusive'), { code: 'conflict' });
    assert.equal(moveAsideOldProfile(profile).kind, 'held');
    if (result.staged) assert.throws(() => applyPendingRestore(dataDir, console, { workspace }), { code: 'conflict' });
    assert.equal(result.last, undefined);
  } else {
    using lease = startupOwnership(dataDir);
    if (state === 'old') {
      if (restore) assert.ok(result.staged);
      if (action === 'import') {
        assert.deepEqual(lease.files, []);
        assert.ok(!fs.existsSync(workspace));
      } else {
        checkDatabase(dataDir, 'old');
        checkWorkspace(dataDir, 'old');
      }
      assert.equal(result.last, undefined);
    } else {
      if (restore || repair) {
        const saved = fs.readdirSync(dataDir).find(name => name.startsWith('before-'));
        assert.ok(saved);
        assert.ok(!fs.existsSync(path.join(dataDir, RESTORE_MARKER)));
        if (action === 'restore') {
          const previous = path.join(dataDir, saved);
          for (const name of ['workspace-skills/shared', 'workspace-agent-skills/a/own']) {
            assert.equal(read(path.join(previous, name)), 'old');
          }
        }
        if (action !== 'import') checkDatabase(path.join(dataDir, saved), 'old');
      } else {
        const note = JSON.parse(read(path.join(dataDir, OLD_PROFILE_FILE)));
        assert.equal(note.reason, { aside: 'older_schema', fresh: 'start_fresh', bring: 'restored' }[action]);
        checkDatabase(note.path, 'old');
        checkWorkspace(note.path, 'old');
      }
      if (action === 'aside' || action === 'fresh') {
        assert.deepEqual(lease.files, []);
        assert.ok(!fs.existsSync(workspace));
      } else {
        checkDatabase(dataDir, 'new');
        checkWorkspace(dataDir, repair ? 'old' : 'new');
      }
    }
  }
  const published = publication === 'published';
  if (restore || repair) {
    if (state === 'new') assert.ok(published);
    const record = path.join(dataDir, 'restore-result.json');
    const expected = { ok: true, at: 1000, from: incoming, backupAt: 1 };
    assert.equal(fs.existsSync(record), restore && published);
    if (restore && published) assert.deepEqual(JSON.parse(read(record)), expected);
    assert.deepEqual(result.last, restore && state === 'new' ? expected : undefined);
    if (repair) {
      const journal = new BootJournal(profile);
      const cleared = { version: 'test', attempts: 0, phase: 'stopped', at: 1000 };
      assert.deepEqual(JSON.parse(read(journal.file)), published ? cleared : pinned);
      assert.deepEqual(journal.problem('test'), published ? undefined : problem);
    }
  }
  for (const id of ['used', 'unused']) {
    using leases = new DisposableStack();
    const account = { id, provider: 'codex', auth: 'cli', home: home(id) };
    const files = droppedLoginFiles(app, accounts, account, [], leases);
    const removable = !marked && id === 'unused' && fs.existsSync(dbFile(dataDir));
    assert.equal(files.length > 0, removable);
    await removeLoginFiles(files);
    if (removable) assert.ok(!fs.existsSync(login(id)));
    else assert.equal(read(login(id)), 'keep');
  }
  if (marked) assert.equal(snapshot(), before);
}

await import('./synthetic-replacement.ts');
if (mode.startsWith('restart')) await restart();
else await run();
