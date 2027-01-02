// The one mapping of a use's value onto settings (shared/model/models-uses.ts useWrite, what Settings' selects and models.setUse
// write), the plan-first rule of Speech to text (planHears) and the fit notes of local models (local-speech-models.ts).
// Owns: nothing in production.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useWrite } from '../../../src/shared/model/models-uses.ts';
import { setUse } from '../../../src/runtime/models/set-use.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const OFFERS = [{ id: 'canary', purpose: 'stt', installed: true }, { id: 'parakeet', purpose: 'stt', installed: false }] as const;

test('useWrite: each value becomes the settings that make it real', () => {
  assert.deepEqual(useWrite('stt', 'codex', OFFERS), { routing: { stt: 'codex' } });
  assert.deepEqual(useWrite('stt', 'canary', OFFERS), { routing: { stt: 'local' }, voice: { localStt: 'canary' } });
  assert.deepEqual(useWrite('stt', 'parakeet', OFFERS), { routing: { stt: 'local' }, download: 'parakeet' });
  assert.deepEqual(useWrite('stt', 'groq:whisper-large-v3', OFFERS), { routing: { stt: 'groq:whisper-large-v3' }, voice: { localStt: '' } });
  assert.deepEqual(useWrite('stt', 'off', OFFERS), { routing: { stt: 'off' }, voice: { localStt: '' } });
  assert.deepEqual(useWrite('stt', 'auto', OFFERS), { routing: { stt: 'auto' } });
  assert.deepEqual(useWrite('voice', 'local', OFFERS), { routing: { voice: 'local' }, voice: { realtime: 'off' } });
  assert.deepEqual(useWrite('voice', 'canary', OFFERS), { routing: { stt: 'local', voice: 'local' }, voice: { localStt: 'canary', realtime: 'off' } });
  assert.deepEqual(useWrite('speech', 'google:gemini-3.8-flash-tts', OFFERS), { routing: { speech: 'google:gemini-3.8-flash-tts' } });
  assert.deepEqual(useWrite('voice', 'gem:gemini-3.8-live', OFFERS), { routing: { voice: 'gem:gemini-3.8-live' }, voice: { realtime: 'auto' } });
  assert.deepEqual(useWrite('work', 'codex', OFFERS), { routing: { work: 'codex' } });
});

test('models.setUse: one call writes the use and starts a missing local model\'s download', async () => {
  const written: unknown[] = [];
  const pulled: string[] = [];
  const s = {
    settings: { get: () => ({ routing: {}, voice: {} }), update: (patch: unknown) => { written.push(patch); } },
    stt: { localModels: () => ({ engine: { ready: true }, models: [{ id: 'parakeet-tdt-0.6b-v3-int8', purpose: 'stt', installed: false }] }) },
    log: { warn: () => {} },
  } as unknown as RuntimeServices;
  await setUse(s, 'stt', 'parakeet-tdt-0.6b-v3-int8', { pull: async (id) => { pulled.push(id); } }).catch(() => undefined); // the answer reads services this stub leaves out
  assert.deepEqual([written, pulled], [[{ routing: { stt: 'local' } }], ['parakeet-tdt-0.6b-v3-int8']]);
  await assert.rejects(setUse(s, 'work', 'off', { pull: async () => {} }), /cannot be turned off/);
  await assert.rejects(setUse(s, 'talking', 'x', { pull: async () => {} }), /use is one of/);
});
