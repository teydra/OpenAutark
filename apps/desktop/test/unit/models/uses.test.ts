// The model uses (shared/model/models-uses.ts, 01.11.2026): one fixed list, each "auto" or a model of any connection;
// which models serve which use; settings.json's Models section (routing/uses-settings.ts: the check).
// Owns: nothing in production.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelsFor, servesUse } from '../../../src/shared/model/models-uses.ts';
import type { ModelInfo } from '../../../src/shared/model/providers.ts';

const model = (id: string, patch: Partial<ModelInfo> = {}): ModelInfo => {
  const [provider, name] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
  return { id, provider: provider as ModelInfo['provider'], model: name, name, engine: 'compatible', efforts: [], caps: {}, tier: 'strong', strengths: {}, available: true, accounts: ['acc_1'], ...patch };
};

test('which models serve which use', () => {
  const chat = model('codex:gpt-6.1-sol', { strengths: { chat: 0.5 } });
  const never = model('local:tev1', { strengths: { chat: -1 } });
  const whisper = model('openai:whisper-1', { functions: ['stt'] });
  const image = model('openai:gpt-image-2', { functions: ['image'] });
  const realtime = model('openai:gpt-realtime');
  const off = model('openai:gpt-6', { available: false });
  const all = [chat, never, whisper, image, realtime, off];
  assert.deepEqual(modelsFor('work', all).map((entry) => entry.id), ['codex:gpt-6.1-sol']);
  assert.deepEqual(modelsFor('decision', all).map((entry) => entry.id), ['codex:gpt-6.1-sol']);
  assert.deepEqual(modelsFor('voice', all).map((entry) => entry.id), ['openai:gpt-realtime']);
  assert.deepEqual(modelsFor('stt', all).map((entry) => entry.id), ['openai:whisper-1']);
  assert.deepEqual(modelsFor('image', all).map((entry) => entry.id), ['openai:gpt-image-2']);
  assert.equal(servesUse(realtime, 'work'), false, 'a realtime stream is no work model');
});
