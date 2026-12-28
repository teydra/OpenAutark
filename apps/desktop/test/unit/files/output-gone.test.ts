// 16.1.16: what a reader gets once the full text of an old tool answer was cleaned up (files/output-cleanup.ts). The steps
// of a turn say so with outputGone (runs.items and agents.log, the two ways to ui/team/run-steps.tsx), an agent reads the
// beginning the journal keeps, and the path of the file is answered with one sentence at once. None of them waits or fails.
// Owns: these assertions only. Never: writes outside its temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { agent } from '../chat/harness.ts';
import { memoryDb, tempDir } from '../store/helpers.ts';
import { wholeOutput } from '../../../src/runtime/context/items.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { OUTPUT_GONE } from '../../../src/runtime/tools/builtin/file-miss.ts';
import type { Blobs } from '../../../src/runtime/files/store.ts';
import { outputName } from '../../../src/runtime/files/tool-outputs.ts';
import type { AgentLogPage } from '../../../src/shared/api/methods-log.ts';
import type { RunItem } from '../../../src/shared/model/runs.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const bytes = (text: string) => new TextEncoder().encode(text);

test('the steps of a turn say that a full output is gone, in runs.items and in the activity log', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const owner = new TestClient(f.server, OWNER);
  const kept = await f.services.files.putOutput!(bytes('kept'.repeat(2_000)), outputName('shell.exec'));
  const cut = await f.services.files.putOutput!(bytes('gone'.repeat(2_000)), outputName('shell.exec'));
  const part = await f.services.files.putOutput!(bytes('part'.repeat(2_000)), outputName('files.read'));
  const run = f.services.runs.start({ id: 'run_1', agentId: 'ag_ava', trigger: 'message' });
  const answer = (callId: string, data: Record<string, unknown>) => {
    f.services.runs.item(run.id, { kind: 'tool_call', name: 'shell.exec', data: { callId, args: {} } });
    f.services.runs.item(run.id, { kind: 'tool_result', data: { callId, ok: true, preview: `beginning of ${callId}`, ...data } });
  };
  answer('kept', { outputBlob: kept.id });
  answer('cut', { outputBlob: cut.id });
  answer('parts', { blobIds: [kept.id, part.id] });
  answer('short', {});
  f.services.runs.finish(run.id, { status: 'done' });
  const marks = (items: RunItem[]) => Object.fromEntries(items.filter((item) => item.kind === 'tool_result').map((item) => [item.data.callId, item.data.outputGone]));

  const before = await owner.call<RunItem[]>('runs.items', { runId: run.id });
  assert.deepEqual(marks(before), { kept: undefined, cut: undefined, parts: undefined, short: undefined }, 'nothing is gone yet');
  const files = f.services.files as Blobs;
  assert.ok(await files.remove(cut.id) && await files.remove(part.id));

  const expected = { kept: undefined, cut: true, parts: true, short: undefined };
  const after = await owner.call<RunItem[]>('runs.items', { runId: run.id });
  assert.deepEqual(marks(after), expected);
  assert.deepEqual(marks((await owner.call<AgentLogPage>('agents.log', { id: 'ag_ava' })).items), expected);
  assert.deepEqual(after.map(({ data: { outputGone: _mark, ...data }, ...item }) => ({ ...item, data })), before, 'nothing else changes: the beginning still stands there');
  assert.deepEqual(marks(f.services.runs.items(run.id)), marks(before), 'the mark is never written to the journal');

  const text = wholeOutput(f.services as never, after.find((item) => item.data.callId === 'cut' && item.kind === 'tool_result')!.data);
  assert.equal(text, 'beginning of cut\n(the full output is no longer stored)', 'an agent reads the beginning and why there is no more');

  const steps = readFileSync(new URL('../../../src/ui/team/run-steps.tsx', import.meta.url), 'utf8');
  assert.match(steps, /outputGone === true && <p class="run-item-note">The full output was cleaned up\.<\/p>/, 'a person reads one calm line below that beginning');
});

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
