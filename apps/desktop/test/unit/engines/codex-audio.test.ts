// B-058 T6 (G7): Codex models that report audio input are listed with audioIn and get recordings as `localAudio`;
// every other model keeps today's text line. The owner's plan models were text+image only on 29.10.2026 (live
// model/list), so these run against a fake app server answer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listCodexModels } from '../../../src/runtime/engines/codex/reads.ts';

const page = (models: unknown[]) => ({ request: async () => ({ data: models, nextCursor: null }) }) as never;
const model = (id: string, inputModalities?: string[]) => ({ model: id, displayName: id, hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low' }], ...(inputModalities ? { inputModalities } : {}) });

test('model/list: an input kind this version does not know keeps the model and the whole list; only the known ones are read', async () => {
  const listed = await listCodexModels(page([model('gpt-7-eye', ['text', 'image', 'video']), model('gpt-7-doc', ['document']), model('gpt-6-luna', ['text'])]), new Map());
  assert.deepEqual(listed.map((entry) => [entry.model, entry.audioIn, entry.vision]), [['gpt-7-eye', false, true], ['gpt-7-doc', false, false], ['gpt-6-luna', false, false]]);
});
