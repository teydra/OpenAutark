// Recall and prompt (R83 E+F): one query word that matches nothing must not hide what the common words find, and a pinned
// code note stands in the prompt with its line breaks and indentation.
// Owns: these assertions only. Never: files, models or the runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WordIndex, type WordDoc } from '../../../src/runtime/knowledge/words.ts';
import { alwaysLines } from '../../../src/runtime/knowledge/always.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { KnowledgeItem } from '../../../src/shared/model/knowledge.ts';

const doc = (id: string, title: string, body = ''): WordDoc => ({ id, version: '1', text: () => ({ title, description: '', body }) });

test('common words still find their texts when the rare word matches none; a rare hit keeps its ranking', () => {
  const index = new WordIndex();
  index.sync(Array.from({ length: 20 }, (_, i) => doc(`n${i}`, `Invoice ${i}`)));
  assert.equal(index.search('invoice totals', 8).length, 8, 'totals matches nothing: the invoice texts stay');
  assert.equal(index.search('invoice', 8).length, 8);
  index.sync([...Array.from({ length: 20 }, (_, i) => doc(`n${i}`, `Invoice ${i}`)), doc('t', 'Totals sheet')]);
  assert.deepEqual(index.search('invoice totals', 8).map((hit) => hit.id), ['t'], 'a rare word that finds something still narrows');
  assert.deepEqual(index.search('invoice totals', 8, (id) => id !== 't').length, 8, 'rare hits all dropped by keep: retry with every word');
  assert.deepEqual(index.search('zzz qqq', 8), []);
});

test('a short pinned note keeps its line breaks and indentation in the prompt', () => {
  const body = 'if ready:\n    send()\narchive()';
  const item = { id: 'note:company:pinned:code.md', title: 'Dispatch', description: '', body, recordedAt: 1_700_000_000_000 } as unknown as KnowledgeItem;
  const services = { clock: { now: () => 1_700_000_000_000 } } as unknown as RuntimeServices;
  const lines = alwaysLines(services, { id: 'a' } as Agent, { notes: [item], skills: [] }, 'UTC');
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith('- Dispatch: ' + body + ' (saved '), lines[0]);
});
