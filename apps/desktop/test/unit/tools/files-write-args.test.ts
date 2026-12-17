// A bad argument of files.write / files.edit (tools/builtin/files.ts) is refused before the file is touched: a data URL
// without ;base64 given as bytes (it was written as unrelated bytes), and old/new/all beside edits (edits won silently).
// Owns: these assertions only. Never: writes outside its temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';

function world(t: { after(fn: () => void): void }) {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'wf-files-args-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const ctx = { services: { paths: { workspace, data: path.join(workspace, 'data') } }, signal: new AbortController().signal } as never;
  const call = async (name: string, args: Record<string, unknown>) => {
    const out = await fileTools().find((tool) => tool.name === name)!.run(args as never, ctx) as ToolOutput;
    const part = out.content[0];
    return { text: part?.type === 'text' ? part.text : '', error: out.isError === true };
  };
  return { workspace, call };
}

test('files.write: a data URL without ;base64 is refused before the file is opened, and the answer says how to send text', async (t) => {
  const w = world(t);
  const file = path.join(w.workspace, 'c.txt');
  writeFileSync(file, 'original');
  for (const content of ['data:text/plain,TEST', 'data:,TEST', 'data:text/plain;charset=utf-8,TEST', 'data:text/plain;name=;base64x,TEST', 'DATA:text/plain,TEST']) {
    for (const append of [false, true]) {
      const out = await w.call('files.write', { path: 'c.txt', content, base64: true, append });
      assert.deepEqual([out.error, readFileSync(file, 'utf8')], [true, 'original'], JSON.stringify({ content, append, out: out.text }));
      assert.match(out.text, /Nothing was written.*without base64/);
    }
  }
  await w.call('files.write', { path: 'new/c.txt', content: 'data:text/plain,TEST', base64: true });
  assert.equal(existsSync(path.join(w.workspace, 'new')), false);
});

test('files.write: a marked data URL is still decoded; a data URL as plain text is written as it stands', async (t) => {
  const w = world(t);
  const read = () => readFileSync(path.join(w.workspace, 'v.txt'), 'utf8');
  for (const content of ['data:text/plain;base64,VEVTVA==', 'data:text/plain;charset=utf-8;BASE64,VEVTVA==', 'data:;base64,VEVTVA==']) {
    assert.equal((await w.call('files.write', { path: 'v.txt', content, base64: true })).error, false, content);
    assert.equal(read(), 'TEST', content);
  }
  assert.equal((await w.call('files.write', { path: 'v.txt', content: 'data:text/plain,TEST' })).error, false);
  assert.equal(read(), 'data:text/plain,TEST');
});

test('files.edit: old, new or all beside edits is refused and the file stays as it was', async (t) => {
  const w = world(t);
  const file = path.join(w.workspace, 'e.txt');
  writeFileSync(file, 'fee=10 tax=20');
  const edits = [{ old: '20', new: '21' }];
  for (const single of [{ old: '10', new: '11' }, { old: '10' }, { new: '' }, { all: true }]) {
    const out = await w.call('files.edit', { path: 'e.txt', ...single, edits });
    assert.deepEqual([out.error, readFileSync(file, 'utf8')], [true, 'fee=10 tax=20'], JSON.stringify({ single, out: out.text }));
    assert.match(out.text, /No change.*not both/);
  }
  assert.equal((await w.call('files.edit', { path: 'e.txt', edits, all: false })).error, false, 'all: false drops nothing');
  assert.equal((await w.call('files.edit', { path: 'e.txt', old: '10', new: '11', all: true })).error, false);
  assert.equal(readFileSync(file, 'utf8'), 'fee=11 tax=21');
});
