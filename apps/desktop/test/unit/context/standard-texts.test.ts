// What the runtime relies on in the shipped standing text (resources/prompts): the marks its code reads and the tools it
// names. The wording is free; its size, order and voice: prompt.test.ts.
// Owns: these assertions only. Never: writes resources.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOW_FILES } from '../../../src/runtime/context/templates.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { shippedHow, shippedPrompt } from './standard-file.ts';

test('the marks the code reads: a <chat> block with its attributes, <idle/>, where closing words go', () => {
  const how = shippedHow();
  for (const mark of ['`<chat to="ID">text</chat>`', '`push`', '`quiet`', '`files="…"`', '`<idle/>`', 'the last line of my input']) assert.ok(how.includes(mark), mark);
});

test('every tool the shipped texts name exists', () => {
  const names = new Set(builtinTools().map((tool) => tool.name));
  const texts = ['identity', ...HOW_FILES, 'models', 'system', 'after-compaction'].map(shippedPrompt).join('\n');
  const named = [...texts.matchAll(/`([a-z]+\.[a-z_]+)[^`]*`/g)].map((match) => match[1]);
  assert.ok(named.length > 0);
  assert.deepEqual(named.filter((name) => !names.has(name)), []);
});

test('nothing of what was removed: no reminders tool, no subconscious, no old memory tools', () => {
  for (const gone of ['tasks.remind', 'subconscious', 'How my mind works', 'memory.browse', 'memory.read', 'vector.']) assert.ok(!shippedHow().includes(gone), gone);
});
