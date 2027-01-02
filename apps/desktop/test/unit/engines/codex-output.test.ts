// Codex engine over a scripted app-server: every agent turn's result names its Codex turn id (a helper turn has no
// session), and native tool output (command output, file diffs) rides on tool_end.output, bounded.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeOutput } from '../../../src/runtime/engines/codex/turn.ts';
import { OUTPUT_CAP, boundOutput } from '../../../src/runtime/engines/output.ts';
test('codex native output: command output and file diffs ride on tool_end.output, bounded to 64k (head and tail)', () => {
  assert.deepEqual(nativeOutput('commandExecution', { aggregatedOutput: '12 passing\n' }), { output: '12 passing\n' });
  assert.deepEqual(nativeOutput('fileChange', { changes: [{ path: 'a.ts', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-a\n+b' }, { path: 'b.ts', kind: 'add' }] }),
    { output: 'update a.ts\n@@ -1 +1 @@\n-a\n+b\nadd b.ts' });
  assert.deepEqual(nativeOutput('mcpToolCall', { result: { content: [{ type: 'text', text: 'found 3' }] } }), { output: 'found 3' });
  assert.deepEqual(nativeOutput('commandExecution', {}), {});
  const long = `HEAD${'x'.repeat(100_000)}TAIL`;
  const cut = nativeOutput('commandExecution', { aggregatedOutput: long }).output!;
  assert.ok(cut.length <= OUTPUT_CAP + 80);
  assert.ok(cut.startsWith('HEAD') && cut.endsWith('TAIL') && /characters cut/.test(cut));
  assert.equal(boundOutput('short'), 'short');
});
