// Inject errors into real file operations in this isolated test process only.
// These checks establish ordering and refusal, not survival of a power cut.
import './synthetic-replacement.ts';
import { assertDisabled, assertRejected, unchanged, windows } from './replacement-refusal.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { companyOwnership, REPLACING, RESTORE_MARKER } from '../../../src/host/company-ownership.ts';
import { applyFreshStart, moveAsideOldProfile, stageBringBack, stageFreshStart } from '../../../src/main/old-profile.ts';
import { replaceDatabase } from '../../../src/runtime/db/replacement.ts';
import { applyPendingRestore, restoreStatusOf } from '../../../src/runtime/portability/restore.ts';
import { OLD_PROFILE_FILE } from '../../../src/shared/model/old-profile.ts';
import { portabilityFixture } from '../portability/fixture.ts';
import { tempDir } from '../store/helpers.ts';

function injectSyncFailure(t: TestContext, matches: (file: string) => boolean) {
  const { openSync, fsyncSync } = fs;
  const paths = new Map<number, string>();
  let failed = false;
  fs.openSync = (file, flags, mode) => {
    const fd = openSync(file, flags, mode);
    paths.set(fd, String(file));
    return fd;
  };
  fs.fsyncSync = fd => {
    const file = paths.get(fd);
    if (file && matches(file)) {
      failed = true;
      throw new Error('injected sync failure at ' + file);
    }
    fsyncSync(fd);
  };
  syncBuiltinESMExports();
  t.after(() => {
    Object.assign(fs, { openSync, fsyncSync });
    syncBuiltinESMExports();
    assert.ok(failed, 'reached the requested sync boundary');
  });
}

function blocked(dir: string) {
  assert.ok(fs.existsSync(path.join(path.dirname(dir), '.' + path.basename(dir) + REPLACING)));
  assert.throws(() => companyOwnership(dir, 'shared'), { code: 'conflict' });
}

for (const boundary of ['saved file', 'saved directory', 'main', 'sidecar', 'data', 'parent']) {
  test('repair refuses injected sync failure at ' + boundary, t => {
    const root = tempDir('wf-sync-');
    t.after(root.cleanup);
    const data = path.join(root.dir, 'company');
    const kept = path.join(data, 'before-repair');
    const live = path.join(data, 'workforce.db');
    const source = path.join(root.dir, 'source.db');
    fs.mkdirSync(data);
    fs.writeFileSync(live, 'original');
    {
      using db = new DatabaseSync(source);
      db.exec('CREATE TABLE example(x)');
    }
    let finished = false;
    if (windows) {
      using owner = companyOwnership(data, 'exclusive');
      return assertDisabled(root.dir, () => replaceDatabase(owner, kept, source, 'repair', () => assert.fail('unexpected publication')));
    }
    const target = new Map([
      ['saved file', path.join(kept, 'workforce.db')], ['saved directory', kept],
      ['main', live], ['sidecar', live + '-wal'], ['data', data], ['parent', root.dir],
    ]).get(boundary);
    injectSyncFailure(t, file => file === target && (finished || boundary.startsWith('saved')));
    {
      using owner = companyOwnership(data, 'exclusive');
      assert.throws(() => replaceDatabase(owner, kept, source, 'repair', () => assert.fail('unexpected publication'), () => {
        fs.writeFileSync(live + '-wal', 'synthetic final sidecar');
        finished = true;
      }), { code: 'conflict' });
    }
    blocked(data);
    blocked(kept);
    assert.equal(fs.readFileSync(path.join(kept, 'workforce.db'), 'utf8'), 'original');
  });
}

for (const boundary of ['carry over', 'forget bound', 'partial copy', 'agent copy', 'workspace file', 'workspace parent', 'data file', 'main', 'staging unlink']) {
  test('restore remains incomplete on ' + boundary + ' failure', async t => {
    const f = portabilityFixture({ fileDb: true });
    t.after(f.cleanup);
    const { data, workspace } = f.paths;
    const skills = path.join(workspace, 'skills');
    const skill = path.join(skills, 'example.md');
    const own = path.join(workspace, 'agents', 'example', 'skills');
    if (boundary === 'agent copy') {
      fs.mkdirSync(own, { recursive: true });
      fs.writeFileSync(path.join(own, 'note.md'), 'agent skill');
    }
    const settings = path.join(data, 'settings.json');
    const live = path.join(data, 'workforce.db');
    const marker = path.join(data, RESTORE_MARKER);
    fs.mkdirSync(skills, { recursive: true });
    fs.writeFileSync(skill, 'full text');
    fs.writeFileSync(settings, '{}');
    const backup = await f.portability.backup();
    if (windows) return assertRejected(f.root, () => f.portability.restore(backup.path));
    await f.portability.restore(backup.path);
    f.db.close();
    fs.writeFileSync(skill, 'newer');
    if (boundary === 'carry over' || boundary === 'forget bound') {
      const imported = boundary === 'forget bound';
      if (imported) fs.unlinkSync(live);
      using db = new DatabaseSync(imported ? path.join(backup.path, 'workforce.db') : live);
      db.exec('DROP TABLE kv');
    } else if (boundary === 'partial copy' || boundary === 'agent copy') {
      const { cpSync } = fs;
      fs.cpSync = (from, to, options) => {
        cpSync(from, to, options);
        if (to === skills && boundary === 'partial copy') fs.truncateSync(skill, 1);
        if (to === own) {
          fs.unlinkSync(path.join(own, 'note.md'));
          throw new Error('injected agent skill copy failure');
        }
      };
      syncBuiltinESMExports();
      t.after(() => { fs.cpSync = cpSync; syncBuiltinESMExports(); });
    } else {
      const target = new Map([['workspace file', skill], ['workspace parent', workspace], ['data file', settings], ['main', live]]).get(boundary);
      injectSyncFailure(t, file => boundary === 'staging unlink' ? file === data && !fs.existsSync(marker) : file === target);
    }
    assert.throws(() => applyPendingRestore(data, f.log, { workspace }), { code: 'conflict' });
    blocked(data);
    blocked(path.join(data, fs.readdirSync(data).find(name => name.startsWith('before-restore-'))!));
    assert.equal(fs.existsSync(marker), boundary !== 'staging unlink');
    assert.equal(restoreStatusOf(data, false).last, undefined);
    assert.equal(fs.existsSync(path.join(data, 'restore-result.json')), false);
    if (boundary === 'agent copy') {
      assert.equal(fs.readFileSync(skill, 'utf8'), 'full text');
      assert.ok(fs.existsSync(own) && !fs.existsSync(path.join(own, 'note.md')));
    }
    if (boundary === 'partial copy') assert.equal(fs.statSync(skill).size, 1);
  });
}

for (const action of ['aside', 'fresh', 'bring']) {
  for (const boundary of ['note', 'directory', 'parent']) {
    test(action + ' retains intent on injected profile ' + boundary + ' sync failure', t => {
      const root = tempDir('wf-profile-sync-');
      t.after(root.cleanup);
      const data = path.join(root.dir, 'Company');
      const old = path.join(root.dir, 'Company-old');
      const note = path.join(data, OLD_PROFILE_FILE);
      const input = { dataDir: data, version: 'test' };
      function profile(dir: string, schema: number) {
        fs.mkdirSync(dir);
        using db = new DatabaseSync(path.join(dir, 'workforce.db'));
        db.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT); INSERT INTO meta VALUES('schema', '${schema}')`);
      }
      profile(data, action === 'aside' ? 90 : 113);
      if (action === 'bring') {
        profile(old, 113);
        fs.writeFileSync(note, JSON.stringify({ path: old, at: 1, reason: 'older_schema' }));
      }
      if (windows) {
        if (action === 'fresh') return assertDisabled(root.dir, () => stageFreshStart(data, 'test', 113));
        if (action === 'bring') return assertDisabled(root.dir, () => stageBringBack(data, 'test', 114));
        const check = unchanged(root.dir);
        assert.deepEqual(moveAsideOldProfile(input), { kind: 'held' });
        check();
        return;
      }
      const target = boundary === 'note' ? note : boundary === 'directory' ? data : root.dir;
      injectSyncFailure(t, file => file === target && fs.existsSync(note) && !fs.existsSync(old));
      const result = action === 'aside' ? moveAsideOldProfile(input)
        : applyFreshStart(input, action === 'fresh' ? stageFreshStart(data, 'test', 113) : stageBringBack(data, 'test', 114));
      assert.equal(result.kind, 'failed');
      blocked(data);
      if (action === 'bring') blocked(old);
      const saved = JSON.parse(fs.readFileSync(note, 'utf8')).path;
      assert.ok(fs.existsSync(path.join(saved, 'workforce.db')));
    });
  }
}

test('failure syncing the final intent removal is reported after the unlink', t => {
  const root = tempDir('wf-unlink-');
  t.after(root.cleanup);
  const data = path.join(root.dir, 'company');
  fs.mkdirSync(data);
  using owner = companyOwnership(data, 'exclusive');
  if (windows) return assertDisabled(root.dir, () => owner.beginReplacement(root.dir));
  const complete = owner.beginReplacement(root.dir);
  const marker = path.join(root.dir, '.company' + REPLACING);
  injectSyncFailure(t, file => file === root.dir && !fs.existsSync(marker));
  assert.throws(complete, /injected sync failure/);
  assert.equal(fs.existsSync(marker), false);
});
