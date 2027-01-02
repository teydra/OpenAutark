// Research round 82 (C, D) – one failing call is recognised by its meaning, not its spelling (runtime/tools/failed-calls.ts):
// the same fields in another order are the same call; absent, null and {} top-level arguments are the same call; nested nulls
// and array order still differ; a resent call id counts once; the engine-native streak uses the same identity.
// Owns: these assertions only. Never: a registry or a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FailedCalls } from '../../../src/runtime/tools/failed-calls.ts';

const error = { isError: true, content: [{ type: 'text' as const, text: 'not found' }] };
const warned = (args: unknown[], ids = ['1', '2', '3']): boolean => {
  const calls = new FailedCalls();
  const outputs = args.map((a, i) => calls.note('run', 'files.read', a, ids[i]!, error));
  return outputs.at(-1)!.content.length > error.content.length;
};

test('the same fields in another order, at any depth, are one call', () => {
  const first = { path: 'notes.txt', lines: 8, nest: { b: 1, a: 2 } };
  assert.equal(warned([first, { nest: { a: 2, b: 1 }, lines: 8, path: 'notes.txt' }, first]), true);
});

test('a resent call id counts once', () => {
  assert.equal(warned([{ x: 1 }, { x: 1 }, { x: 1 }], ['1', '1', '2']), false);
});
