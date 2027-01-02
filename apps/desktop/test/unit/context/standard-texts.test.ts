// What the runtime relies on in the shipped standing text (resources/prompts): the marks its code reads and the tools it
// names. The wording is free; its size, order and voice: prompt.test.ts.
// Owns: these assertions only. Never: writes resources.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOW_FILES } from '../../../src/runtime/context/templates.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { shippedPrompt } from './standard-file.ts';

test('every tool the shipped texts name exists', () => {
  const names = new Set(builtinTools().map((tool) => tool.name));
  const texts = ['identity', ...HOW_FILES, 'work-leading', 'chat-tool', 'models', 'system', 'after-compaction'].map(shippedPrompt).join('\n');
  const named = [...texts.matchAll(/`([a-z]+\.[a-z_]+)[^`]*`/g)].map((match) => match[1]);
  assert.ok(named.length > 0);
  assert.deepEqual(named.filter((name) => !names.has(name)), []);
});
