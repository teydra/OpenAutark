// Wish 2 (19.12.2026): where a person chooses a model, each model stands once – not once per plan or key –, the newest version of
// each family first, the older ones apart.
// Owns: these assertions only (src/ui/lib/model-fit.ts modelChoices).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelChoices } from '../../../src/ui/lib/model-fit.ts';
import type { ModelInfo } from '../../../src/shared/model/providers.ts';

const model = (id: string) => ({ id, name: id, model: id.slice(id.indexOf(':') + 1) }) as unknown as ModelInfo;
const ids = (list: ModelInfo[]) => list.map((entry) => entry.id);
const LIST = [
  'openrouter:anthropic/claude-opus-5.5', 'anthropic:claude-opus-5-5', 'claude:claude-opus-5-5', 'codex:gpt-6.1-sol', 'openai:gpt-6.1-sol', 'claude:claude-haiku-5-5',
  'claude:claude-opus-4-6', 'openrouter:anthropic/claude-opus-4.6', 'codex:gpt-5.4-sol',
].map(model);

test('each model once, however many plans and keys list it; the newest of each family apart from its older versions', () => {
  const { current, older } = modelChoices(LIST);
  assert.deepEqual(ids(current), ['anthropic:claude-opus-5-5', 'codex:gpt-6.1-sol', 'claude:claude-haiku-5-5'], "the maker's own copy before a gateway's");
  assert.deepEqual(ids(older), ['claude:claude-opus-4-6', 'codex:gpt-5.4-sol']);
});

test('the chosen copy stands for its model, else one that is not billed per use', () => {
  const paid = (id: string) => /^(anthropic|openai):/.test(id);
  assert.deepEqual(ids(modelChoices(LIST, undefined, paid).current), ['claude:claude-opus-5-5', 'codex:gpt-6.1-sol', 'claude:claude-haiku-5-5']);
  assert.deepEqual(ids(modelChoices(LIST, 'openai:gpt-6.1-sol', paid).current), ['claude:claude-opus-5-5', 'openai:gpt-6.1-sol', 'claude:claude-haiku-5-5']);
  assert.deepEqual(ids(modelChoices(LIST, 'openrouter:anthropic/claude-opus-4.6').older), ['openrouter:anthropic/claude-opus-4.6', 'codex:gpt-5.4-sol']);
});

test('a family whose newest version is not on offer shows the newest one that is', () => {
  const { current, older } = modelChoices(LIST.filter((entry) => !entry.model.includes('opus-5')));
  assert.deepEqual(ids(current), ['codex:gpt-6.1-sol', 'claude:claude-haiku-5-5', 'claude:claude-opus-4-6']);
  assert.deepEqual(ids(older), ['codex:gpt-5.4-sol']);
});