// Portability (runtime/portability/*): backup = a copy of the data folder (database via VACUUM INTO, the other
// entries – the memory tree too – as they are, the workspace's and its agents' skills; no CLI logins, logs, old chat copy chats/ or earlier backups); restore =
// staged, then put back at the next start with the replaced data moved aside; "Export" = one JSON file with the
// agent, its folder's texts and its notes (secrets redacted).

import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { copyEntry, DB_FILE, isTempFile } from '../../../src/runtime/portability/backup.ts';
import { applyPendingRestore, restorePending, stageRestore } from '../../../src/runtime/portability/restore.ts';
import { restoreStatus } from '../../../src/runtime/portability/service.ts';
import { assertReplacement, interruptWriter } from '../db/interrupted-sqlite.ts';
import { portabilityFixture, remember, SECRET_VALUE } from './fixture.ts';

test('backup copies the data folder (not logins, logs, chats or old backups) and the workspace skills', async () => {
  const f = portabilityFixture({ fileDb: true });
  try {
    mkdirSync(path.join(f.paths.data, 'agents', 'ag_x'), { recursive: true });
    writeFileSync(path.join(f.paths.data, 'agents', 'ag_x', 'SYSTEM.md'), '# X\n');
    writeFileSync(path.join(f.paths.data, 'theme.css'), ':root { --accent: red; }\n');
    writeFileSync(path.join(f.paths.data, 'settings.json'), '{ "profile": { "name": "Ada" } }\n');
    mkdirSync(path.join(f.paths.data, 'custom'), { recursive: true });
    mkdirSync(path.join(f.paths.data, 'chats'), { recursive: true });
    writeFileSync(path.join(f.paths.accounts, 'login.json'), '{}');
    writeFileSync(path.join(f.paths.data, 'next-due.json.tmp'), '{}'); // an atomic write's temp file, renamed away at any moment
    mkdirSync(path.join(f.paths.workspace, 'skills', 'my-skill'), { recursive: true });
    writeFileSync(path.join(f.paths.workspace, 'skills', 'my-skill', 'SKILL.md'), '---\nname: my-skill\n---\n');
    const result = await f.portability.backup();
    const entries = readdirSync(result.path).sort();
    assert.ok(entries.includes('workforce.db') && entries.includes('manifest.json') && entries.includes('agents') && entries.includes('theme.css'));
    assert.equal(readFileSync(path.join(result.path, 'settings.json'), 'utf8'), '{ "profile": { "name": "Ada" } }\n', 'settings.json is in the backup');
    assert.ok(entries.includes('workspace-skills'));
    const note = remember(f, f.manager.id, 'Office', 'Berlin');
    const withMemory = await f.portability.backup(path.join(f.root, 'second-backup'));
    const copied = path.join(withMemory.path, 'memory', ...note.id.split(':'));
    assert.match(readFileSync(copied, 'utf8'), /title: Office[\s\S]*Berlin/, 'the memory tree is in the backup');
    assert.equal(statSync(copied).mtimeMs, statSync(path.join(f.paths.data, 'memory', ...note.id.split(':'))).mtimeMs, 'with its file times');
    for (const left of ['accounts', 'logs', 'chats', 'backups', 'tmp', 'custom', 'next-due.json.tmp']) assert.ok(!entries.includes(left), `${left} is not copied`);
    assert.equal(JSON.parse(readFileSync(path.join(result.path, 'manifest.json'), 'utf8')).format, 'workforce-backup');
    assert.ok(result.bytes > 0);
  } finally { f.cleanup(); }
});

test('temp files at any depth stay out: device sync\'s <file>.<uuid>.tmp, uploads in blobs/tmp, skills in flight', async () => {
  const f = portabilityFixture({ fileDb: true });
  try {
    mkdirSync(path.join(f.paths.data, 'memory', 'agent'), { recursive: true });
    writeFileSync(path.join(f.paths.data, 'memory', 'agent', 'x.md'), 'kept\n');
    writeFileSync(path.join(f.paths.data, 'memory', 'agent', 'x.md.0b1c.tmp'), 'half\n');
    mkdirSync(path.join(f.paths.blobs, 'tmp'), { recursive: true });
    writeFileSync(path.join(f.paths.blobs, 'tmp', 'y.part'), 'upload');
    writeFileSync(path.join(f.paths.blobs, 'tmp', 'z.bin'), 'in flight');
    mkdirSync(path.join(f.paths.workspace, 'skills', 's'), { recursive: true });
    writeFileSync(path.join(f.paths.workspace, 'skills', 's', 'SKILL.md'), '---\nname: s\n---\n');
    writeFileSync(path.join(f.paths.workspace, 'skills', 's', 'SKILL.md.9f.tmp'), 'half');
    mkdirSync(path.join(f.paths.workspace, 'agents', 'ag_x', 'skills', 'own'), { recursive: true });
    writeFileSync(path.join(f.paths.workspace, 'agents', 'ag_x', 'skills', 'own', 'notes.md.1.tmp'), 'half');
    const result = await f.portability.backup();
    assert.equal(readFileSync(path.join(result.path, 'memory', 'agent', 'x.md'), 'utf8'), 'kept\n');
    assert.ok(!existsSync(path.join(result.path, 'memory', 'agent', 'x.md.0b1c.tmp')), 'a nested .tmp is not copied');
    const blobsIn = path.join(result.path, path.relative(f.paths.data, f.paths.blobs));
    assert.ok(!existsSync(path.join(blobsIn, 'tmp')), 'blobs/tmp (uploads in progress) is not copied');
    assert.ok(existsSync(path.join(result.path, 'workspace-skills', 's', 'SKILL.md')) && !existsSync(path.join(result.path, 'workspace-skills', 's', 'SKILL.md.9f.tmp')));
    assert.ok(!existsSync(path.join(result.path, 'workspace-agent-skills', 'ag_x', 'own', 'notes.md.1.tmp')));
    assert.ok(isTempFile('a.json.tmp') && isTempFile('b.part') && !isTempFile('tmp.md'));
  } finally { f.cleanup(); }
});

test('an entry gone between readdir and the copy leaves nothing behind, not even a half-copied folder', async () => {
  const f = portabilityFixture();
  try {
    const target = path.join(f.root, 'snapshot', 'memory');
    mkdirSync(target, { recursive: true });
    writeFileSync(path.join(target, 'half.md'), 'copied before the folder vanished');
    await copyEntry(path.join(f.paths.data, 'vanished'), target);
    assert.ok(!existsSync(target), 'the partial target is removed');
    await copyEntry(path.join(f.paths.data, 'also-gone.json'), path.join(f.root, 'snapshot', 'also-gone.json'));
    assert.ok(!existsSync(path.join(f.root, 'snapshot', 'also-gone.json')));
  } finally { f.cleanup(); }
});

test('restore is staged, then put back at the next start; the replaced data moves aside', async () => {
  const f = portabilityFixture({ fileDb: true });
  try {
    const kept = remember(f, f.manager.id, 'Office', 'Berlin');
    writeFileSync(path.join(f.paths.data, 'theme.css'), 'old\n');
    writeFileSync(path.join(f.paths.data, 'settings.json'), '{ "profile": { "company": "Old Co" } }\n');
    const ownSkill = (slug: string, name: string) => path.join(f.paths.workspace, 'agents', slug, 'skills', name, 'SKILL.md');
    mkdirSync(path.dirname(ownSkill('ag_x', 'weekly-review')), { recursive: true });
    writeFileSync(ownSkill('ag_x', 'weekly-review'), '---\nname: weekly-review\n---\nCheck every team.\n');
    const backup = await f.portability.backup();
    assert.ok(existsSync(path.join(backup.path, 'workspace-agent-skills', 'ag_x', 'weekly-review', 'SKILL.md')), 'an agent’s own skill is in the backup');
    rmSync(path.join(f.paths.workspace, 'agents', 'ag_x', 'skills'), { recursive: true });
    mkdirSync(path.dirname(ownSkill('ag_y', 'later')), { recursive: true });
    writeFileSync(ownSkill('ag_y', 'later'), '---\nname: later\n---\n');
    remember(f, f.manager.id, 'Later', 'written after the backup');
    writeFileSync(path.join(f.paths.data, 'theme.css'), 'new\n');
    writeFileSync(path.join(f.paths.data, 'settings.json'), '{ "profile": { "company": "New Co" } }\n');
    await assert.rejects(f.portability.restore(path.join(f.paths.data, 'agents')), /outside the data folder/);
    await f.portability.restore(backup.path);
    assert.equal(restoreStatus({ paths: f.paths, host: {} } as never).staged?.path, path.resolve(backup.path));
    f.db.close();
    assert.equal(restorePending(f.paths.data), true);
    assert.equal(applyPendingRestore(f.paths.data, f.log, { workspace: f.paths.workspace, now: Date.UTC(2026, 9, 31, 12) }), true);
    assert.equal(readFileSync(path.join(f.paths.data, 'theme.css'), 'utf8'), 'old\n');
    assert.equal(readFileSync(path.join(f.paths.data, 'settings.json'), 'utf8'), '{ "profile": { "company": "Old Co" } }\n', 'the settings come back');
    assert.match(readFileSync(ownSkill('ag_x', 'weekly-review'), 'utf8'), /Check every team/, 'the agent’s own skill comes back');
    assert.ok(!existsSync(ownSkill('ag_y', 'later')), 'a later agent skill moves aside');
    const notes = path.join(f.paths.data, 'memory', 'agents', f.manager.id);
    assert.deepEqual(readdirSync(notes).filter((name) => !name.startsWith('_')), ['office.md'], `${kept.id} is back, the later note is not`);
    assert.ok(readdirSync(path.join(f.paths.data, readdirSync(f.paths.data).find((name) => name.startsWith('before-restore-'))!, 'memory', 'agents', f.manager.id)).includes('later.md'), 'the later note stays aside');
    assert.ok(readdirSync(f.paths.data).some((name) => name.startsWith('before-restore-')), 'the replaced data stays aside');
    assert.equal(restorePending(f.paths.data), false);
    assert.equal(restoreStatus({ paths: f.paths, host: { restart: async () => undefined } } as never).last?.ok, true);
  } finally { f.cleanup(); }
});

test('restoring or importing keeps run history but clears initiating account metadata', async () => {
  const f = portabilityFixture({ fileDb: true });
  try {
    f.db.run(`INSERT INTO runs (id, agent_id, trigger, status, initiator_person_id)
      VALUES ('synthetic-run', ?, 'message', 'done', 'per_fixture')`, [f.manager.id]);
    const backup = await f.portability.backup();
    f.db.close();
    const imported = path.join(f.root, 'new-company');
    mkdirSync(imported);
    const readRun = (dir: string) => {
      const db = new DatabaseSync(path.join(dir, DB_FILE), { readOnly: true });
      try { return db.prepare("SELECT status, initiator_person_id FROM runs WHERE id = 'synthetic-run'").get(); }
      finally { db.close(); }
    };
    for (const dir of [f.paths.data, imported]) {
      stageRestore(dir, backup.path, Date.UTC(2026, 9, 31, 12));
      assert.equal(applyPendingRestore(dir, f.log), true);
      assert.equal(readRun(dir)?.status, 'done');
      assert.equal(readRun(dir)?.initiator_person_id, null);
    }
    assert.equal(readRun(backup.path)?.initiator_person_id, 'per_fixture', 'the source snapshot is never modified');
  } finally { f.cleanup(); }
});

test('a broken staged backup is refused once and the data stays', async () => {
  const f = portabilityFixture({ fileDb: true });
  try {
    const backup = await f.portability.backup();
    await f.portability.restore(backup.path);
    writeFileSync(path.join(backup.path, 'manifest.json'), '{ broken');
    f.db.close();
    assert.equal(applyPendingRestore(f.paths.data, f.log), false);
    assert.equal(restorePending(f.paths.data), false);
    assert.ok(existsSync(path.join(f.paths.data, 'restore-failed.json')));
    assert.equal(restoreStatus({ paths: f.paths, host: {} } as never).last?.ok, false);
  } finally { f.cleanup(); }
});

test('Export writes one redacted JSON file (Duplicate is the skill agent-duplicate, no method)', async () => {
  const f = portabilityFixture();
  try {
    const source = f.org.create({ name: 'Vic', role: 'Video editor', instructions: `Cut fast. Key ${SECRET_VALUE}`, mode: 'video', createdBy: 'human' });
    remember(f, source.id, 'Format', '9:16 for shorts');
    const file = await f.portability.exportAgent(source.id);
    const doc = JSON.parse(new TextDecoder().decode(await f.files.read(file.id)));
    assert.equal(doc.format, 'workforce-agent');
    assert.equal(doc.agent.role, 'Video editor');
    assert.ok(!JSON.stringify(doc).includes(SECRET_VALUE), 'secret values are redacted');
    assert.deepEqual(doc.knowledge.map((note: { title: string }) => note.title), ['Format']);
  } finally { f.cleanup(); }
});

test('a damaged incoming database fails before replacing the live database', async () => {
  const f = portabilityFixture({ fileDb: true });
  try {
    const backup = await f.portability.backup();
    f.db.run(`INSERT INTO runs (id, agent_id, trigger, status) VALUES ('live-only', ?, 'message', 'done')`, [f.manager.id]);
    f.db.close();
    stageRestore(f.paths.data, backup.path, Date.now());
    writeFileSync(path.join(backup.path, DB_FILE), 'not a sqlite database');
    assert.equal(applyPendingRestore(f.paths.data, f.log), false);
    const live = new DatabaseSync(path.join(f.paths.data, DB_FILE), { readOnly: true });
    try { assert.ok(live.prepare("SELECT id FROM runs WHERE id = 'live-only'").get()); }
    finally { live.close(); }
    assert.equal(readdirSync(f.paths.data).some((n) => n.startsWith('.restore-stage-')), false);
  } finally { f.cleanup(); }
});

test('process exit before promotion leaves the previous database live and the staged copy scrubbed', async () => {
  const f = portabilityFixture({ fileDb: true });
  try {
    f.db.run(`INSERT INTO runs (id, agent_id, trigger, status, initiator_person_id)
      VALUES ('before-backup', ?, 'message', 'done', 'per_fixture')`, [f.manager.id]);
    const backup = await f.portability.backup();
    f.db.run(`INSERT INTO runs (id, agent_id, trigger, status) VALUES ('live-only', ?, 'message', 'done')`, [f.manager.id]);
    f.db.close();
    const data = f.paths.data;
    const livePath = path.join(data, DB_FILE);
    stageRestore(data, backup.path, Date.now());
    const moduleUrl = new URL('../../../src/runtime/portability/restore.ts', import.meta.url).href;
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `
      import fs from 'node:fs';
      import path from 'node:path';
      import { syncBuiltinESMExports } from 'node:module';
      const [moduleUrl, data, livePath] = process.argv.slice(1);
      const rename = fs.renameSync;
      fs.renameSync = (src, dst) => {
        if (dst === livePath && path.basename(path.dirname(src)).startsWith('.restore-stage-')) process.exit(79);
        return rename(src, dst);
      };
      syncBuiltinESMExports();
      const { applyPendingRestore } = await import(moduleUrl);
      const log = { debug() {}, info() {}, warn() {}, error: console.error };
      applyPendingRestore(data, log);
    `, moduleUrl, data, livePath], { encoding: 'utf8', timeout: 15_000 });
    assert.equal(result.status, 79, result.error?.message ?? result.stderr);
    const live = new DatabaseSync(livePath, { readOnly: true });
    try { assert.ok(live.prepare("SELECT id FROM runs WHERE id = 'live-only'").get()); }
    finally { live.close(); }
    const staged = readdirSync(data).find((name) => name.startsWith('.restore-stage-'));
    assert.ok(staged);
    const db = new DatabaseSync(path.join(data, staged, DB_FILE), { readOnly: true });
    try { assert.equal(db.prepare("SELECT initiator_person_id FROM runs WHERE id = 'before-backup'").get()?.initiator_person_id, null); }
    finally { db.close(); }
  } finally { f.cleanup(); }
});

test('restore rejects snapshot sidecars before touching the active database', async () => {
  const f = portabilityFixture({ fileDb: true });
  try {
    const backup = await f.portability.backup();
    f.db.close();
    const live = path.join(f.paths.data, DB_FILE);
    const original = readFileSync(live);
    for (const suffix of ['-journal', '-wal', '-shm']) {
      const file = path.join(backup.path, DB_FILE + suffix);
      stageRestore(f.paths.data, backup.path, Date.now());
      writeFileSync(file, 'synthetic sidecar');
      assert.equal(applyPendingRestore(f.paths.data, f.log), false, suffix);
      assert.equal(restorePending(f.paths.data), false);
      assert.deepEqual(readFileSync(live), original);
      assert.equal(existsSync(live + suffix), false);
      rmSync(file);
    }
  } finally { f.cleanup(); }
});

test('restore refuses orphan SQLite sidecars even without a previous main file', async () => {
  const f = portabilityFixture({ fileDb: true });
  try {
    const backup = await f.portability.backup();
    f.db.close();
    const data = path.join(f.root, 'import');
    mkdirSync(data);
    const suffixes = ['-journal', '-wal', '-shm'];
    for (const suffix of suffixes) writeFileSync(path.join(data, DB_FILE + suffix), suffix);
    stageRestore(data, backup.path, Date.now());
    assert.equal(applyPendingRestore(data, f.log), false);
    assert.equal(existsSync(path.join(data, DB_FILE)), false);
    for (const suffix of suffixes) assert.equal(readFileSync(path.join(data, DB_FILE + suffix), 'utf8'), suffix);
  } finally { f.cleanup(); }
});

for (const mode of ['DELETE', 'WAL'] as const) {
  test(`restore preserves interrupted ${mode} recovery and installs a clean copy after recovery`, async () => {
    const f = portabilityFixture({ fileDb: true });
    try {
      const backup = await f.portability.backup();
      f.db.close();
      const data = f.paths.data;
      const live = path.join(data, DB_FILE);
      const recover = interruptWriter(live, mode);
      stageRestore(data, backup.path, Date.now());
      assert.equal(applyPendingRestore(data, f.log), false);
      assert.equal(restorePending(data), false);
      recover();
      stageRestore(data, backup.path, Date.now());
      assert.equal(applyPendingRestore(data, f.log), true);
      assertReplacement(live);
    } finally { f.cleanup(); }
  });
}
