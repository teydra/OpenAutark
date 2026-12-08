// The one field's send (src/ui/tasks/TaskInput.tsx submitLine): it has no owner chooser (08.12.2026), so a line goes to the
// task door with no target and no "Only me" choice – the runtime's one rule decides (tasks/quick.ts: Autark picks, a timed
// line stays the person's, Settings' "AI helps" off keeps every line theirs).
// Owns: these assertions only. Never: a real runtime (rpc.call is a fake) or rendering.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rpc } from '../../../src/ui/lib/rpc.ts';

const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  calls.push({ method, params });
  return { tasks: [], failed: [] };
};
const { submitLine } = await import('../../../src/ui/tasks/TaskInput.tsx');
const { lineOf } = await import('../../../src/ui/tasks/page-state.ts');

test('a typed line is sent without a target and without an "Only me" choice, and the field is empty again', async () => {
  const line = lineOf('main');
  line.text.value = 'Book the venue';
  assert.equal(await submitLine('main'), true);
  assert.deepEqual(calls.map((call) => call.method), ['tasks.addLine']);
  assert.deepEqual(Object.keys(calls[0].params).sort(), ['clientId', 'text']);
  assert.equal(line.text.value, '');
});
