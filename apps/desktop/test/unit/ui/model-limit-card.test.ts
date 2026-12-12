// #620 leftovers 5-7 (Sara on 0.3.53): the "too small" card says its numbers in the main line, sends to Settings when no connected model is
// big enough (the list the picker reads), and an older card's Retry is known to be replaced by a newer one.
// Owns: these assertions only (src/ui/chat/model-limit.ts, src/ui/lib/model-fit.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sizeLine, supersededCards } from '../../../src/ui/chat/model-limit.ts';
import { biggerModels } from '../../../src/ui/lib/model-fit.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { ModelInfo } from '../../../src/shared/model/providers.ts';

const model = (id: string, contextTokens: number | undefined, extra: Partial<ModelInfo> = {}) => ({ id, name: id, available: true, caps: { contextTokens }, strengths: { chat: 0.5 }, ...extra }) as unknown as ModelInfo;
const card = (id: string, authorId: string, meta: Record<string, unknown> = {}) => ({ id, authorId, authorKind: 'agent', state: 'failed', meta: { modelContextRequired: 50880, modelContextRejected: 'gemma3:1b', ...meta } }) as unknown as Message;

test('5: the main line names the model\'s window and the task\'s size; no window known, only the size; a missed model has its own news', () => {
  const all = [model('gemma3:1b', 32768)];
  assert.equal(sizeLine(card('m1', 'a'), all), 'gemma3:1b has 32,768 tokens, this task needs about 50,880.');
  assert.equal(sizeLine(card('m1', 'a'), [model('gemma3:1b', undefined)]), 'This task needs about 50,880 tokens.');
  assert.equal(sizeLine(card('m1', 'a', { modelMissed: 'Haiku 5.5: no account' }), all), undefined);
});

test('6: the card\'s "bigger model" list is the picker\'s: none big enough, only the rejected one, or an unavailable one → empty', () => {
  const all = [model('gemma3:1b', 32768), model('tiny', 8192), model('off', 200000, { available: false })];
  assert.deepEqual(biggerModels(all, 50880, 'gemma3:1b'), []);
  assert.deepEqual(biggerModels([...all, model('big', 200000), model('unsaid', undefined)], 50880, 'gemma3:1b').map((m) => m.id), ['big', 'unsaid']);
  assert.deepEqual(biggerModels([model('big', 200000)], 50880, undefined, { runs: [], paid: [] }), [], 'models.runnable narrows it');
});

test('review of #676 (SHOULD 2, NIT 1): the picker\'s button says "Add a bigger model" like the card; Retry\'s title only while Retry is greyed out', () => {
  const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
  assert.match(readFileSync(path.join(ui, 'team/AgentModelPicker.tsx'), 'utf8'), /<span>Add a bigger model<\/span>/);
  const item = readFileSync(path.join(ui, 'chat/MessageItem.tsx'), 'utf8');
  assert.match(item, /const stale = props\.superseded && !bigger;/);
  assert.match(item, /disabled=\{busy \|\| stale\} title=\{stale \? 'A newer try failed the same way\. Add a bigger model first\.' : undefined\}/);
});

test('7: an older card is replaced once a newer one of the same agent exists; another agent\'s card and a plain failure are not', () => {
  const plain = { id: 'm3', authorId: 'a', authorKind: 'agent', state: 'failed', meta: {} } as unknown as Message;
  const replaced = supersededCards([card('m1', 'a'), card('m2', 'b'), card('m4', 'a'), plain]);
  assert.deepEqual([...replaced], ['m1']);
});
