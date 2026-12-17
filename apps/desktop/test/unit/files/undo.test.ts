// The way back after an overwrite (files/undo.ts), on real files in a temp folder: files.write over a file, files.undo,
// the old bytes back; the first version wins; a skipped copy is said in the write's answer; the 7-day sweep.
// Owns: these assertions only. Never: touches anything outside its own temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { sweepUndo, UNDO_KEEP_MS, UNDO_MAX_BYTES } from '../../../src/runtime/files/undo.ts';

function world(t: { after(fn: () => void): void }, taskId: string | null = 'task_u1') {
  const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'wf-undo test-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const data = path.join(base, 'X Companies', 'company-2');
  const workspace = path.join(data, 'workspace');
  mkdirSync(workspace, { recursive: true });
  const ctx = {
    agent: { id: 'ag_a', name: 'Ada' }, runId: 'r1', mode: 'general', signal: new AbortController().signal, status: () => undefined,
    ...(taskId ? { taskId } : {}),
    services: { paths: { data, workspace, temp: path.join(data, 'tmp'), accounts: path.join(base, 'logins') }, host: {}, secrets: { redact: (v: string) => v } },
  } as unknown as ToolContext;
  const tools = fileTools();
  const call = async (name: string, args: Record<string, unknown>) => {
    const out = await tools.find((tool) => tool.name === name)!.run(args as never, ctx) as ToolOutput;
    const part = out.content[0];
    return { text: part?.type === 'text' ? part.text : '', error: out.isError === true };
  };
  return { base, data, workspace, call };
}

test('undo: files.write over a file, files.undo – the old bytes are back; the version before the task wins', async (t) => {
  const w = world(t);
  const file = path.join(w.workspace, 'report v1.md');
  const old = Buffer.from([0x23, 0x20, 0xc3, 0xa4, 0x0d, 0x0a, 0x00, 0xff, 0x41]); // CRLF, a NUL, a lone 0xFF: bytes, not text
  writeFileSync(file, old);
  assert.equal((await w.call('files.write', { path: file, content: 'first overwrite' })).error, false);
  await w.call('files.write', { path: file, content: ' appended', append: true });
  await w.call('files.write', { path: file, content: 'second overwrite' });
  await w.call('files.write', { path: path.join(w.workspace, 'new.md'), content: 'made by the task' });
  assert.equal(readFileSync(file, 'utf8'), 'second overwrite');
  const undo = await w.call('files.undo', {});
  console.log(undo.text);
  assert.equal(undo.error, false);
  assert.match(undo.text, /^RESTORED .*report v1\.md$/);
  assert.deepEqual(readFileSync(file), old, 'byte for byte as before the task');
  assert.equal(existsSync(path.join(w.workspace, 'new.md')), true, 'a file the task made stays (said in the module header)');
});

test('undo: two spellings of one Windows file keep one version, the one before the task', { skip: process.platform !== 'win32' }, async (t) => {
  const w = world(t);
  const file = path.join(w.workspace, 'Report.txt');
  writeFileSync(file, 'start');
  await w.call('files.edit', { path: 'Report.txt', old: 'start', new: 'draft' });
  await w.call('files.edit', { path: 'report.txt', old: 'draft', new: 'final' });
  const undo = await w.call('files.undo', {});
  assert.equal(undo.text, `RESTORED ${file}`, 'one row, the first spelling');
  assert.equal(readFileSync(file, 'utf8'), 'start');
});

test('undo: a skipped copy is said in the write\'s answer – company data, a secret-looking name, over 20 MB, no task', async (t) => {
  const w = world(t);
  const inData = path.join(w.data, 'settings.json');
  const secret = path.join(w.workspace, '.env');
  const big = path.join(w.workspace, 'big.bin');
  writeFileSync(inData, '{}');
  writeFileSync(secret, 'KEY=1');
  writeFileSync(big, Buffer.alloc(UNDO_MAX_BYTES + 1));
  for (const [file, why] of [[inData, /No undo copy of .*settings\.json: .*lies inside this company's data folder/], [secret, /No undo copy of .*\.env: its name looks like a secret/], [big, /No undo copy of .*big\.bin: it is over 20 MB/]] as const) {
    const out = await w.call('files.write', { path: file, content: 'x' });
    console.log(JSON.parse(out.text).undo);
    assert.match(JSON.parse(out.text).undo, why);
  }
  assert.equal(existsSync(path.join(w.data, 'undo', 'task_u1')), false, 'nothing was copied');
  assert.match((await w.call('files.undo', {})).text, /^No kept file versions/);
  const free = world(t, null);
  const loose = path.join(free.workspace, 'a.txt');
  writeFileSync(loose, 'old');
  assert.match(JSON.parse((await free.call('files.write', { path: loose, content: 'new' })).text).undo, /this call belongs to no task/);
  assert.match((await free.call('files.undo', {})).text, /belongs to no task/);
  const fresh = (await w.call('files.write', { path: path.join(w.workspace, 'brand new.txt'), content: 'x' })).text;
  assert.equal(JSON.parse(fresh).undo, undefined, 'a new file has nothing to keep and says nothing');
});

test('undo: the 7-day sweep removes an old task folder and keeps a fresh one', async (t) => {
  const w = world(t);
  const oldDir = path.join(w.data, 'undo', 'task_old');
  const freshDir = path.join(w.data, 'undo', 'task_fresh');
  for (const dir of [oldDir, freshDir]) { mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, 'paths.tsv'), ''); }
  const eightDaysAgo = new Date(Date.now() - UNDO_KEEP_MS - 24 * 60 * 60_000);
  utimesSync(oldDir, eightDaysAgo, eightDaysAgo);
  await sweepUndo(w.data);
  assert.equal(existsSync(oldDir), false, 'older than 7 days: gone');
  assert.equal(existsSync(freshDir), true, 'fresh: kept');
});
