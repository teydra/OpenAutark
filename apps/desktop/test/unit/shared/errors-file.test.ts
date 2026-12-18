// A failed file write says why and what to do (shared/errors.ts toErrorData): EACCES, EPERM and EROFS are 'forbidden',
// ENOENT is 'not_found', each with the path and a next step. Before this, a read-only folder read as "Something went
// wrong" and the agent gave up or claimed success (benchmark gap a1).
// Owns: these assertions only. Never: writes outside its temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorkforceError, toErrorData } from '../../../src/shared/errors.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';

/** A Node-style file-system error: the errno code and the path, as fs throws them. */
function fsError(code: string, file: string): Error {
  return Object.assign(new Error(`${code}: test, open '${file}'`), { code, errno: -1, syscall: 'open', path: file });
}

const GENERIC = 'Something went wrong. It was logged.';

test('EACCES and EPERM: forbidden, with the path and the next step', () => {
  for (const code of ['EACCES', 'EPERM']) {
    const data = toErrorData(fsError(code, '/data/readonly/note.md'));
    assert.equal(data.code, 'forbidden', code);
    assert.equal(data.message, 'No permission for /data/readonly/note.md. Use a path in the workspace folder instead, or get access to it.');
    assert.equal(data.retryAfterMs, undefined);
  }
});

test('EROFS: forbidden, the path is on a read-only disk, next step the workspace', () => {
  const data = toErrorData(fsError('EROFS', '/mnt/cd/out.txt'));
  assert.equal(data.code, 'forbidden');
  assert.equal(data.message, '/mnt/cd/out.txt is on a read-only disk. Use a path in the workspace folder instead.');
});

test('ENOENT: not_found, with the path and a check', () => {
  const data = toErrorData(fsError('ENOENT', '/home/a/missing/x.md'));
  assert.equal(data.code, 'not_found');
  assert.equal(data.message, 'No file or folder at /home/a/missing/x.md. Check the path and its spelling.');
});

test('without a path the texts stay whole', () => {
  const bare = (code: string) => Object.assign(new Error(code), { code });
  assert.equal(toErrorData(bare('EACCES')).message, 'No permission for this path. Use a path in the workspace folder instead, or get access to it.');
  assert.equal(toErrorData(bare('EROFS')).message, 'This path is on a read-only disk. Use a path in the workspace folder instead.');
  assert.equal(toErrorData(bare('ENOENT')).message, 'No file or folder at this path. Check the path and its spelling.');
});

test('other errno codes and plain errors stay internal', () => {
  assert.deepEqual(toErrorData(fsError('ENOSPC', '/x')), { code: 'internal', message: GENERIC });
  assert.deepEqual(toErrorData(new Error('boom')), { code: 'internal', message: GENERIC });
  assert.deepEqual(toErrorData('EACCES'), { code: 'internal', message: GENERIC });
});

test('a WorkforceError and an error object with a known code keep their own text', () => {
  assert.deepEqual(toErrorData(new WorkforceError('forbidden', 'Path is outside the folder.')), { code: 'forbidden', message: 'Path is outside the folder.', retryAfterMs: undefined, details: undefined });
  assert.deepEqual(toErrorData({ code: 'not_found', message: 'Gone.' }), { code: 'not_found', message: 'Gone.' });
});

test('a real read-only folder: files.write fails with forbidden and the path', { skip: process.getuid?.() === 0 ? 'root ignores file modes' : false }, async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-errors-file-'));
  const locked = path.join(root, 'locked');
  mkdirSync(locked);
  chmodSync(locked, 0o555);
  t.after(() => { chmodSync(locked, 0o755); rmSync(root, { recursive: true, force: true }); });
  // Windows does not enforce directory modes (chmod only reaches a file's read-only attribute): a write into the folder succeeds, so there is nothing to refuse.
  // Found by trying it, not by the OS name: where the folder really is read-only the test below runs in full.
  const modesEnforced = (() => { try { writeFileSync(path.join(locked, 'probe'), ''); return false; } catch { return true; } })();
  if (!modesEnforced) return t.skip('this OS does not enforce directory modes (Windows): a read-only folder cannot be made with chmod here');
  const tool = fileTools().find((entry) => entry.name === 'files.write')!;
  const ctx = { services: { paths: { workspace: root } }, agent: { id: 'ag_a', name: 'Ada' }, runId: 'r1', mode: 'general', signal: new AbortController().signal, status: () => undefined } as never;
  const file = path.join(locked, 'note.md');
  const error = await tool.run({ path: file, content: 'hi' } as never, ctx).then(() => assert.fail('a write into a read-only folder must fail'), (caught: unknown) => caught);
  const data = toErrorData(error);
  assert.equal(data.code, 'forbidden');
  assert.equal(data.message, `No permission for ${file}. Use a path in the workspace folder instead, or get access to it.`);
});

test('a real missing file: readFile fails with not_found and the path', async () => {
  const missing = path.join(os.tmpdir(), `wf-errors-missing-${process.pid}`, 'none.md');
  const error = await readFile(missing).then(() => assert.fail('the file must not exist'), (caught: unknown) => caught);
  const data = toErrorData(error);
  assert.equal(data.code, 'not_found');
  assert.equal(data.message, `No file or folder at ${missing}. Check the path and its spelling.`);
});

test('spawn errors stay internal: a program that is missing or not executable is not a path problem', () => {
  for (const code of ['ENOENT', 'EACCES']) {
    const error = Object.assign(new Error(`spawn adb ${code}`), { code, errno: -1, syscall: 'spawn adb', path: 'adb' });
    assert.deepEqual(toErrorData(error), { code: 'internal', message: GENERIC }, code);
  }
});
