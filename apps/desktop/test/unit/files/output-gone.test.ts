// files.read of an old tool answer whose full text was cleaned up (files/output-cleanup.ts) answers with one sentence at
// once; any other missing file is still looked for.
// Owns: these assertions only. Never: writes outside its temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { agent } from '../chat/harness.ts';
import { memoryDb, tempDir } from '../store/helpers.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { OUTPUT_GONE } from '../../../src/runtime/tools/builtin/file-miss.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';


test('files.read of a cleaned-up output answers one sentence at once; any other missing file is still looked for', async (t) => {
  const temp = tempDir();
  t.after(temp.cleanup);
  const db = memoryDb();
  const [workspace, blobs] = [path.join(temp.dir, 'ws'), path.join(temp.dir, 'blobs')];
  for (const dir of [workspace, blobs]) mkdirSync(dir);
  const services = { db, paths: { workspace, blobs }, secrets: { redact: (text: string) => text } };
  const ctx = { services, agent: { id: 'ag_a', name: 'Ada' }, runId: 'r1', mode: 'general', signal: new AbortController().signal, status: () => undefined } as never;
  const read = async (file: string) => {
    const out = await fileTools().find((tool) => tool.name === 'files.read')!.run({ path: file } as never, ctx) as ToolOutput;
    return { error: out.isError === true, text: out.content.map((part) => ('text' in part ? part.text : '')).join('') };
  };
  const id = 'ab'.repeat(32);
  assert.deepEqual(await read(path.join(blobs, id.slice(0, 2), id)), { error: true, text: OUTPUT_GONE });

  const other = await read(path.join(blobs, 'notes.md'));
  assert.match(other.text, /^No file at /, 'a name that is no stored file');
  const elsewhere = await read(path.join(workspace, id));
  assert.match(elsewhere.text, /^No file at /, 'a hash outside the file store');
  db.run('INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)', [id, 'report.pdf', 'application/pdf', 3, 1]);
  assert.match((await read(path.join(blobs, id.slice(0, 2), id))).text, /^No file at /, 'its card is still here: the file is missing, not cleaned up');
});
