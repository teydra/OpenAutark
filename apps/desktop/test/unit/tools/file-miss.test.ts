// B-080 (live 05.–08.11.2026: 198 reads of a path that does not exist, the answer only "No file at X."): a miss of
// files.read, files.list, files.search and media.view shows what is there (tools/builtin/file-miss.ts missText) – the
// old first line, the folder a relative path counts from, the nearest folder's listing (folders first, hidden entries
// left out, at most 40), the entries of exactly that name below the nearest folder, my own folder and the workspace
// (bounded: 15,000 entries, 1.5 s; no dependency folders; a nearest folder holding the workspace after it), and for a
// linked PC's call the listing only. B-080 wave 3: the first missing folder of the path is looked for too ("The file lies
// at:", "A folder named … lies at:"), the walk goes on one folder above the nearest one, the workspace is no broad folder.
// Review: a first missing folder without the rest takes no hit slot; a drive root, the home folder and a folder above my
// own folder or the workspace are never that next folder (searchRoots).
// Owns: these assertions only. Never: writes outside its temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { mediaView } from '../../../src/runtime/tools/builtin/media-view.ts';
import { MISS_ENTRIES, MISS_MS, searchRoots } from '../../../src/runtime/tools/builtin/file-miss.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';

function world() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-file-miss-'));
  const workspace = path.join(root, 'ws');
  const put = (rel: string, body = 'x\n') => { const file = path.join(workspace, rel); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, body); };
  put(path.join('a', 'b', 'OWNER-CURRENT.md'));
  put(path.join('a', 'b', 'alpha.md'));
  put(path.join('a', 'b', '.hidden-note'));
  mkdirSync(path.join(workspace, 'a', 'b', 'g01'), { recursive: true });
  mkdirSync(path.join(workspace, 'a', 'b', 'Zeta'), { recursive: true });
  put(path.join('x', 'merge.py'));
  put(path.join('x', 'node_modules', 'pkg', 'merge.py'));
  const tools = fileTools();
  const services = { paths: { workspace }, secrets: { redact: (value: string) => value } };
  const ctx = (extra: Record<string, unknown> = {}) => ({ services, agent: { id: 'ag_a', name: 'Ada' }, runId: 'r1', mode: 'general', signal: new AbortController().signal, status: () => undefined, ...extra }) as never;
  const run = async (name: string, args: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    const tool = name === 'media.view' ? mediaView : tools.find((entry) => entry.name === name)!;
    const out = await tool.run(args as never, ctx(extra)) as ToolOutput;
    return { error: out.isError === true, lines: out.content.map((part) => ('text' in part ? part.text : '')).join('').split('\n') };
  };
  return { root, workspace, put, run, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('files.read of a missing file: the old first line, where a relative path counts from, the nearest folder and that no file has the name', async () => {
  const w = world();
  try {
    const { error, lines } = await w.run('files.read', { path: 'a/b/README.md' });
    assert.equal(error, true);
    assert.deepEqual(lines, [
      `No file at a/b/README.md (a relative path counts from the workspace ${w.workspace}).`,
      `${path.join(w.workspace, 'a', 'b')} holds: g01/, Zeta/, alpha.md, OWNER-CURRENT.md`,
      `No file named README.md below ${path.join(w.workspace, 'a', 'b')}, ${path.join(w.workspace, 'a')} and ${w.workspace}.`, // B-080 wave 3: a/b, then one folder above it
    ]);
  } finally { w.cleanup(); }
});

test('files.read one folder off: the file of that name is named by its absolute path (no dependency folders)', async () => {
  const w = world();
  try {
    const { lines } = await w.run('files.read', { path: path.join(w.workspace, 'a', 'c', 'MERGE.py') });
    assert.equal(lines[0], `No file at ${path.join(w.workspace, 'a', 'c', 'MERGE.py')}.`, 'an absolute path: no note');
    assert.equal(lines[1], `${path.join(w.workspace, 'a')} holds: b/`);
    assert.deepEqual(lines.slice(2), ['A file named MERGE.py lies at:', path.join(w.workspace, 'x', 'merge.py')], 'case ignored, node_modules left out');
  } finally { w.cleanup(); }
});

test('a call from a linked PC gets the listing only', async () => {
  const w = world();
  try {
    const { lines } = await w.run('files.read', { path: 'a/c/merge.py' }, { fromPc: 'laptop' });
    assert.deepEqual(lines, [`No file at a/c/merge.py (a relative path counts from the workspace ${w.workspace}).`, `${path.join(w.workspace, 'a')} holds: b/`]);
  } finally { w.cleanup(); }
});

test(`a tree beyond ${MISS_ENTRIES.toLocaleString('en-US')} entries: the name search ends within its bound and names no hit`, { timeout: 120_000 }, async () => {
  const w = world();
  try {
    const big = path.join(w.workspace, 'big');
    mkdirSync(big, { recursive: true });
    for (let i = 0; i < MISS_ENTRIES + 60; i++) writeFileSync(path.join(big, `f${i}.txt`), '');
    const started = Date.now();
    const { lines } = await w.run('files.read', { path: 'big/missing.txt' });
    const took = Date.now() - started;
    assert.ok(took < MISS_MS + 1_500, `took ${took} ms`);
    assert.match(lines[1], /^.*big holds: (f\d+\.txt, ){39}f\d+\.txt, \+15020 more$/);
    assert.ok(!lines.some((line) => line.includes('lies at')), lines.join('\n'));
    assert.match(lines[2], /^No file named missing\.txt below .* – the search stopped after (15,000 entries|1\.5 s)\.$/);
  } finally { w.cleanup(); }
});
