// What files.undo may restore (files/undo.ts): only what a task really changed, and it says when it cannot. Real files in a
// temp folder; a read-only file for a failed write, a folder in place of paths.tsv for an index that cannot be written.
// Owns: these assertions only. Never: touches anything outside its own temp folder.

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { undoTask } from '../../../src/runtime/files/undo.ts';

function world(t: { after(fn: () => void): void }) {
  const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'wf-undo life-')));
  const data = path.join(base, 'X Companies', 'company-2');
  const workspace = path.join(data, 'workspace');
  mkdirSync(workspace, { recursive: true });
  const file = path.join(workspace, 'doc.txt');
  writeFileSync(file, 'original');
  t.after(() => { chmodSync(file, 0o666); rmSync(base, { recursive: true, force: true }); });
  const ctx = {
    agent: { id: 'ag_a', name: 'Ada' }, runId: 'r1', mode: 'general', taskId: 'task_u1', signal: new AbortController().signal, status: () => undefined,
    services: { paths: { data, workspace, temp: path.join(data, 'tmp'), accounts: path.join(base, 'logins') }, host: {}, secrets: { redact: (v: string) => v } },
  } as unknown as ToolContext;
  const tools = fileTools();
  const call = async (name: string, args: Record<string, unknown>) => {
    const out = await tools.find((tool) => tool.name === name)!.run(args as never, ctx) as ToolOutput;
    const part = out.content[0];
    return part?.type === 'text' ? part.text : '';
  };
  const write = async (content: string) => (JSON.parse(await call('files.write', { path: file, content })) as { undo?: string }).undo;
  const taskFolder = path.join(data, 'undo', 'task_u1');
  return { data, file, call, write, taskFolder, list: path.join(taskFolder, 'paths.tsv'), read: () => readFileSync(file, 'utf8') };
}

for (const [name, args] of [['files.write', { content: 'attempt' }], ['files.edit', { old: 'original', new: 'attempt' }]] as const) {
  test(`undo: a failed ${name} changed nothing, so my later correction stays`, async (t) => {
    const w = world(t);
    chmodSync(w.file, 0o444);
    await assert.rejects(w.call(name, { path: w.file, ...args }));
    assert.equal(w.read(), 'original');
    chmodSync(w.file, 0o666);
    writeFileSync(w.file, 'my correction');
    assert.match((await undoTask(w.data, 'task_u1')).text, /^No kept file versions/); // the task menu's restore
    assert.match(await w.call('files.undo', {}), /^No kept file versions/);
    assert.equal(w.read(), 'my correction');
    assert.deepEqual(readdirSync(w.taskFolder), [], 'the pending copy is gone');
  });
}

test('undo: after a failed write the next good one keeps the version that was then there', async (t) => {
  const w = world(t);
  chmodSync(w.file, 0o444);
  await assert.rejects(w.write('attempt'));
  chmodSync(w.file, 0o666);
  writeFileSync(w.file, 'my correction');
  await w.write('second try');
  await w.call('files.undo', {});
  assert.equal(w.read(), 'my correction');
});

test('undo: a failed write leaves an earlier kept version alone', async (t) => {
  const w = world(t);
  await w.write('draft');
  chmodSync(w.file, 0o444);
  await assert.rejects(w.write('attempt'));
  chmodSync(w.file, 0o666);
  await w.call('files.undo', {});
  assert.equal(w.read(), 'original');
});

test('undo: a write that broke off half way can be undone', async (t) => {
  const w = world(t);
  const real = fsp.writeFile;
  mock.method(fsp, 'writeFile', async (file: string) => {
    await real(file, 'att');
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  });
  syncBuiltinESMExports();
  try { await assert.rejects(w.write('attempt'), /disk full/); } finally { mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(w.read(), 'att');
  await w.call('files.undo', {});
  assert.equal(w.read(), 'original');
});

test('undo: a list that cannot be written is said at every write; once it can, the first version is listed', async (t) => {
  const w = world(t);
  mkdirSync(w.list, { recursive: true });
  assert.match(String(await w.write('draft')), /^No undo copy of .*doc\.txt: /);
  assert.match(String(await w.write('draft 2')), /^No undo copy of .*doc\.txt: /, 'still no way back: said again');
  rmdirSync(w.list);
  assert.equal(await w.write('final'), undefined);
  await w.call('files.undo', {});
  assert.equal(w.read(), 'original', 'the copy from before the task, not the draft');
});
