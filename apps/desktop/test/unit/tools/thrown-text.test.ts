// Round 16: a plain throw inside a tool reaches the agent by its own words (masked) and is logged – not as
// "Something went wrong. It was logged." with nothing logged. Known errors keep their own text.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { ctxFor, setup, tool } from './helpers.ts';

const textOf = (out: ToolOutput) => out.content.map((part) => (part as { text?: string }).text ?? '').join('\n');

function rig(thrown: unknown) {
  const h = setup();
  const warned: Array<[string, Record<string, unknown> | undefined]> = [];
  (h.services as RuntimeServices).log = { debug() {}, info() {}, error() {}, warn: (message: string, data?: Record<string, unknown>) => { warned.push([message, data]); } };
  const registry = new Registry({ services: () => h.services as RuntimeServices });
  registry.register(tool('page.go', 'read', { run: async () => { throw thrown; } }));
  return { call: () => registry.call('page.go', {}, ctxFor(h), 'call_1'), warned };
}

test('a plain Error thrown in a tool reaches the agent by its words, masked, and is logged', async () => {
  const r = rig(new Error('Pass tab to work in another of these tabs. Key sk-abc123 was used.'));
  const out = await r.call();
  assert.equal(out.isError, true);
  assert.equal(textOf(out), 'The tool failed: Pass tab to work in another of these tabs. Key secret://sec_1 was used.');
  assert.deepEqual(r.warned, [['tool threw', { tool: 'page.go', error: 'Pass tab to work in another of these tabs. Key secret://sec_1 was used.' }]]);
});

test('a long plain error is clipped to 300 characters', async () => {
  const out = await rig(new TypeError('x'.repeat(1000))).call();
  assert.equal(textOf(out), `The tool failed: ${'x'.repeat(300)}`);
});

test('a known error keeps its own text and is not logged as a throw', async () => {
  const r = rig(new WorkforceError('not_found', 'No such tab.'));
  assert.equal(textOf(await r.call()), 'No such tab.');
  assert.deepEqual(r.warned, []);
});

test('a throw that is not an Error keeps the generic sentence', async () => {
  assert.equal(textOf(await rig('a string').call()), 'Something went wrong. It was logged.');
});
