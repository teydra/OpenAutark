// Round 54 H + I: what the file tools did not look at or did not show, they say.
//  - files.search: folders below the depth bound make the result partial and one is named as the narrower path;
//  - files.read: a byte-cut tail never counts as part of line 1 when line 1 came whole.
// Owns: these assertions only.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tempDir } from '../store/helpers.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { searchTool } from '../../../src/runtime/tools/builtin/files-search.ts';
import type { ToolDef, ToolOutput } from '../../../src/runtime/tools/types.ts';

const TEMP = tempDir('wf-files-partial-');
after(() => TEMP.cleanup());

const ctx = { services: { paths: { workspace: TEMP.dir }, secrets: { redact: (value: string) => value } }, signal: new AbortController().signal, agent: { id: 'ag_1' }, runId: 'run_1', mode: 'general', status: () => undefined } as never;
const run = async (tool: ToolDef, args: Record<string, unknown>) => (await tool.run(args as never, ctx) as ToolOutput).content.map((part) => ('text' in part ? part.text : '')).join('');
const put = (rel: string, body: string) => { const file = path.join(TEMP.dir, rel); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, body); };

test('files.search says the result is partial when folders lie below the depth bound, and the named path finds the rest', async () => {
  const search = searchTool({ resolve: async (_ctx, given) => path.resolve(TEMP.dir, given ?? '.'), home: () => '' });
  put(`h/${'x/'.repeat(13)}invoice.txt`, 'RECEIPT');
  put('h/y/z/shallow.txt', 'MEMO');
  const answer = await run(search, { path: 'h', query: 'RECEIPT', content: true });
  assert.ok(answer.startsWith('No file contains "RECEIPT" in the searched part below h.\n'), answer);
  const deeper = /Partial result: 1 folder deeper than 12 levels not searched – narrow the search with path, e\.g\. "([^"]+)"\./.exec(answer)?.[1];
  assert.equal(deeper, `h${'/x'.repeat(13)}`, answer);
  assert.match(await run(search, { path: deeper, query: 'RECEIPT', content: true }), /^1 hit shown/);
  const shallow = await run(search, { path: 'h', query: 'MEMO', content: true });
  assert.match(shallow, /^1 hit shown[^\n]*\nh\/y\/z\/shallow\.txt:1: MEMO\n/, 'folders beside the deep one are still searched');
  assert.match(shallow, /Partial result: /, 'hits do not hide what was left out');
  assert.doesNotMatch(await run(search, { path: 'h/y', query: 'none', content: true }), /Partial|searched part/);
});

test('files.read with a byte cut inside line 2: only the whole line 1 and where to go on', async () => {
  const read = fileTools().find((entry) => entry.name === 'files.read')!;
  put('i.txt', 'rate\n4500');
  const next = 'rate\n[Lines 1–1 of at least 1 shown – continue with files.read fromLine: 2, or find lines with files.search (content: true).]';
  assert.equal(await run(read, { path: 'i.txt', maxBytes: 7, lines: 1 }), next);
  assert.equal(await run(read, { path: 'i.txt', maxBytes: 7 }), next);
  assert.match(await run(read, { path: 'i.txt', maxBytes: 3 }), /^rat\n\[Line 1 is only partly shown, the first 3 of 9 bytes hold no line break/, 'a cut first line keeps its retry');
});
