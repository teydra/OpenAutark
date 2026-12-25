// Claude session sweeps (6.1.21): a mark goes only on proof the transcript is gone and the session is still free.
// Real engine, marks in memory, synthetic files under a temporary home. No login, CLI or OS-specific permissions.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, promises as fsp, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClaudeEngine } from '../../../src/runtime/engines/claude/engine.ts';
import { findTranscript, nodeFiles, type FileOps } from '../../../src/runtime/engines/claude/files.ts';
import { projectFolder } from '../../../src/runtime/engines/claude/stale.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor } from '../engines/fakes.ts';
import { managedStore } from '../engines/managed-fixture.ts';

function session(t: TestContext, files: FileOps = nodeFiles) {
  const home = mkdtempSync(path.join(os.tmpdir(), 'wf-claude-mark-'));
  const { db, store } = managedStore();
  t.after(() => { db.close(); rmSync(home, { recursive: true, force: true }); });
  const own = account({ provider: 'claude', home });
  const engine = new ClaudeEngine({ supervisor: testSupervisor(fakeSpawn().spawn), finder: fakeFinder({ claude: '/bin/claude' }), tempDir: home, files, env: {}, managed: store });
  const ref = randomUUID();
  const key = { engine: 'claude', account: own.id, ref };
  const dir = path.join(home, 'projects', projectFolder(home));
  const file = path.join(dir, `${ref}.jsonl`);
  const mark = (name: string) => store.seal(key, name, { bytes: 3, tail: 'x' }, '2.1.303');
  mark(file);
  const stale = { before: Infinity, folders: [home], free: () => true };
  return { home, ref, dir, file, mark, stale, marked: () => store.transcript(key), sweep: () => engine.deleteSession(own, ref, stale) };
}

test('an unreadable projects folder keeps the mark; a missing folder on the next sweep clears it', async (t) => {
  const s = session(t);
  const read = t.mock.method(fsp, 'readdir', async () => { throw Object.assign(new Error('busy'), { code: 'EACCES' }); });
  assert.equal(await findTranscript(nodeFiles, s.home, s.ref), undefined); // ordinary resume still falls back
  await assert.rejects(s.sweep(), { code: 'EACCES' });
  assert.equal(s.marked(), s.file);
  read.mock.restore();
  assert.equal(await s.sweep(), 'missing');
  assert.equal(s.marked(), undefined);
});

test('a failed transcript stat keeps its mark, including when checking other projects for a missing session', async (t) => {
  const s = session(t);
  mkdirSync(s.dir, { recursive: true });
  const stat = t.mock.method(fsp, 'stat', async () => { throw Object.assign(new Error('unavailable'), { code: 'EIO' }); });
  assert.equal(await findTranscript(nodeFiles, s.home, s.ref), undefined);
  await assert.rejects(s.sweep(), { code: 'EIO' });
  s.stale.folders = []; // now only the fallback lookup sees this project
  await assert.rejects(s.sweep(), { code: 'EIO' });
  assert.equal(s.marked(), s.file);
  stat.mock.restore();
  assert.equal(await s.sweep(), 'missing');
  assert.equal(s.marked(), undefined);
});

test('a missing session no longer free to forget keeps its mark', async (t) => {
  const s = session(t);
  s.stale.free = () => false;
  assert.equal(await s.sweep(), 'kept');
  assert.equal(s.marked(), s.file);
});

test('a mark renewed during the final file operation survives the deletion', async (t) => {
  const files = { ...nodeFiles };
  const s = session(t, files);
  mkdirSync(s.dir, { recursive: true });
  writeFileSync(s.file, '{}\n');
  const next = path.join(s.home, 'new', `${s.ref}.jsonl`);
  files.rm = async (file) => {
    await nodeFiles.rm(file);
    s.mark(next);
    s.stale.free = () => false;
  };
  assert.equal(await s.sweep(), 'deleted');
  assert.equal(s.marked(), next);
});

test('an offline projects link keeps the transcript mark', async (t) => {
  const s = session(t);
  symlinkSync(path.join(s.home, 'offline'), path.join(s.home, 'projects'), 'junction');
  await assert.rejects(s.sweep(), { code: 'ENOENT' });
  assert.equal(s.marked(), s.file);
});
