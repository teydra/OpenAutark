// What the runtime relies on in the shipped standing text (resources/prompts): the marks its code reads and the tools it
// names. The wording is free; its size, order and voice: prompt.test.ts.
// Owns: these assertions only. Never: writes resources.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOW_FILES } from '../../../src/runtime/context/templates.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { shippedHow, shippedPrompt } from './standard-file.ts';

test('the marks the code reads: a <chat> block with its attributes, <idle/>', () => {
  const how = shippedHow();
  for (const mark of ['A line reaches someone only as a `<chat to="ID">text</chat>` block', '`push`', '`quiet`', '`files="…"`', '`<idle/>`']) assert.ok(how.includes(mark), mark);
});

// CEO 19.12.2026 (1.1.2 #165–#169): agents wrote "I compacted my context …" and "I'm starting without context" to him, and
// a turn's last words were posted for them. The fix takes the triggers out instead of adding a rule against them: no
// receiver of closing words, no talk of a context that is cut or reset – one plain sentence on when to write.
test('CEO 19.12.2026: a turn may end without a post; no shipped text leads an agent to talk about its own context', () => {
  const texts = ['identity', ...HOW_FILES, 'work-leading', 'chat-tool', 'models', 'system', 'after-compaction'].map((name) => [name, shippedPrompt(name)] as const);
  assert.ok(shippedHow().includes('When whoever wrote to me would probably want an answer, I send it to them as a `<chat>` block before I end, or during the work when that helps them; otherwise I send nothing.'), 'when to write');
  for (const [name, text] of texts) {
    for (const gone of ['closing words', '→ My closing', 'can be reset', 'can be cut', 'compacted myself', 'next compaction', 'when my context is big', 'Autark asks', 'starts fresh', 'without context', 'outside my context']) {
      assert.ok(!text.includes(gone), `${name}: ${gone}`);
    }
    assert.doesNotMatch(text, /don't (tell|mention)|never (tell|mention)|not (tell|mention) .*(context|compact)/i, `${name}: no topic rule in its place`);
  }
});

test('every tool the shipped texts name exists', () => {
  const names = new Set(builtinTools().map((tool) => tool.name));
  const texts = ['identity', ...HOW_FILES, 'work-leading', 'chat-tool', 'models', 'system', 'after-compaction'].map(shippedPrompt).join('\n');
  const named = [...texts.matchAll(/`([a-z]+\.[a-z_]+)[^`]*`/g)].map((match) => match[1]);
  assert.ok(named.length > 0);
  assert.deepEqual(named.filter((name) => !names.has(name)), []);
});

test('nothing of what was removed: no reminders tool, no subconscious, no old memory tools', () => {
  for (const gone of ['tasks.remind', 'subconscious', 'How my mind works', 'memory.browse', 'memory.read', 'vector.']) assert.ok(!shippedHow().includes(gone), gone);
});
