// Round 54 B + J (tools/builtin/files.ts) on real files: two changes of one file started together are both kept (one
// takes its turn after the other, under any spelling; another file does not wait), and a paste takes the file's line
// endings. The first call is held at its undo copy, so the overlap does not depend on timing.
// Owns: these assertions only. Never: touches anything outside its own temp folder.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

function world(t: TestContext) {
  const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'wf-edit-turns-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const data = path.join(base, 'X Companies', 'company-2');
  const workspace = path.join(data, 'workspace');
  mkdirSync(workspace, { recursive: true });
  const tools = fileTools();
  const call = async (name: string, args: Record<string, unknown>, taskId = 'task_a') => {
    const ctx = {
      agent: { id: 'ag_a', name: 'Ada' }, runId: 'r1', mode: 'general', signal: new AbortController().signal, status: () => undefined, taskId,
      services: { paths: { data, workspace, temp: path.join(data, 'tmp'), accounts: path.join(base, 'logins') }, host: {}, secrets: { redact: (v: string) => v } },
    } as unknown as ToolContext;
    const out = await tools.find((tool) => tool.name === name)!.run(args as never, ctx) as ToolOutput;
    const part = out.content[0];
    assert.notEqual(out.isError, true, part?.type === 'text' ? part.text : '');
  };
  const file = (name: string, body: string) => { const at = path.join(workspace, name); writeFileSync(at, body); return at; };
  return { call, file, read: (at: string) => readFileSync(at, 'utf8') };
}

/** Holds the first undo copy (the step between a call's read and its write) until release(). */
function holdFirstCopy(t: TestContext) {
  const real = fs.copyFile;
  let release!: () => void, reached!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const atCopy = new Promise<void>((resolve) => { reached = resolve; });
  let first = true;
  t.mock.method(fs, 'copyFile', async (...args: Parameters<typeof real>) => {
    if (first) { first = false; reached(); await held; }
    return real(...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return { atCopy, release };
}

/** Whether `call` ends while the first one is still held: an unqueued call takes milliseconds, a queued one never does. */
const endsNow = (call: Promise<void>) => Promise.race([call.then(() => true), new Promise<boolean>((resolve) => setTimeout(resolve, 1000, false))]);

test('files.edit: two edits of one file started together both stay, under another spelling too', { timeout: 20_000 }, async (t) => {
  const w = world(t);
  const at = w.file('price.txt', 'fee=10 tax=20');
  const other = w.file('other.txt', 'a');
  const gate = holdFirstCopy(t);
  const fee = w.call('files.edit', { path: 'price.txt', old: '10', new: '11' });
  await gate.atCopy;
  await w.call('files.edit', { path: other, old: 'a', new: 'b' }); // another file does not wait
  const tax = w.call('files.edit', { path: process.platform === 'win32' ? at.toUpperCase() : './price.txt', old: '20', new: '21' }, 'task_b');
  const early = await endsNow(tax);
  gate.release();
  await Promise.all([fee, tax]);
  assert.deepEqual([early, w.read(at), w.read(other)], [false, 'fee=11 tax=21', 'b']);
});

test('files.write: an append started during an edit of the same file is not lost', { timeout: 20_000 }, async (t) => {
  const w = world(t);
  const at = w.file('log.txt', 'fee=10');
  const gate = holdFirstCopy(t);
  const edit = w.call('files.edit', { path: at, old: '10', new: '11' });
  await gate.atCopy;
  const append = w.call('files.write', { path: 'log.txt', content: ' paid', append: true });
  const early = await endsNow(append);
  gate.release();
  await Promise.all([edit, append]);
  assert.deepEqual([early, w.read(at)], [false, 'fee=11 paid']);
});

test('files.edit: a CRLF paste into an LF file gets LF; a file without line breaks takes the text as given', async (t) => {
  const w = world(t);
  const lf = w.file('unix.txt', 'one\ntwo\nthree\n');
  await w.call('files.edit', { path: lf, old: 'two', new: 'A\r\nB' });
  assert.equal(w.read(lf), 'one\nA\nB\nthree\n');
  await w.call('files.edit', { path: lf, edits: [{ old: 'A\r\nB', new: 'C\r\nD\nE' }, { old: 'three', new: '3\r\n4' }] });
  assert.equal(w.read(lf), 'one\nC\nD\nE\n3\n4\n');
  const flat = w.file('one-line.txt', 'x');
  await w.call('files.edit', { path: flat, old: 'x', new: 'a\r\nb' });
  assert.equal(w.read(flat), 'a\r\nb');
});
