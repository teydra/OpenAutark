// B-058 T6: the catalog's media models – ElevenLabs and fal.ai accounts list their curated models (no /models of
// their own) as function specialists the resolver finds and the router never runs a turn on; Groq's whisper
// models serve speech to text; the name rules classify the current media families; listings keep audioIn.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account, agent, mode, setup } from './harness.ts';
import { sanitizeListing } from '../../../src/runtime/models/catalog-merge.ts';
import { Catalog } from '../../../src/runtime/models/catalog.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { functionStatus } from '../../../src/runtime/models/functions.ts';
import { STATIC_MEDIA_MODELS } from '../../../src/runtime/media/providers/models.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { EngineModel } from '../../../src/runtime/engines/types.ts';

const listed = (model: string, extra: Partial<EngineModel> = {}): EngineModel => ({ model, name: model, efforts: [], ...extra });

test('ElevenLabs and fal.ai accounts: curated models in the catalog, found by the function resolver, never routed for chat', async () => {
  const h = setup();
  h.accounts.upsert(account('acc_eleven', 'elevenlabs'), false);
  h.accounts.upsert(account('acc_fal', 'fal'), false);
  await h.catalog.refresh({ force: true });
  const ids = h.catalog.list().map((model) => model.id).sort();
  assert.deepEqual(ids, [...STATIC_MEDIA_MODELS.elevenlabs!.map((m) => `elevenlabs:${m.model}`), ...STATIC_MEDIA_MODELS.fal!.map((m) => `fal:${m.model}`)].sort());
  for (const model of h.catalog.list()) {
    assert.equal(model.available, true, model.id);
    assert.equal(model.engine, 'compatible', `${model.id}: the placeholder engine`);
    assert.deepEqual(model.accounts, [model.provider === 'fal' ? 'acc_fal' : 'acc_eleven']);
  }
  assert.equal(functionStatus(h.services, 'tts').choice?.modelId, 'elevenlabs:eleven_v4');
  assert.equal(functionStatus(h.services, 'video').choice?.modelId, 'fal:minimax/h3-max-turbo/text-to-video');
  assert.equal(functionStatus(h.services, 'image').choice?.accountId, 'acc_fal');
  assert.equal(functionStatus(h.services, 'sound').choice?.modelId, 'fal:fal-ai/elevenlabs/sound-effects/v2', 'the cheaper route of the same sound model');
  assert.equal(functionStatus(h.services, 'stt').choice, undefined);
  await assert.rejects(h.router.route({ agent: agent('ag_1'), mode: mode('chat') }), (error: unknown) => error instanceof WorkforceError);

  // A restart reads the rows back: the functions stay (the table, not the name 'v2'), no engine was ever asked.
  const reread = new Catalog({ services: () => h.services, priors: Priors.empty() });
  assert.deepEqual(reread.get('fal:fal-ai/elevenlabs/sound-effects/v2')?.functions, ['sound']);
  assert.deepEqual(reread.get('fal:fal-ai/z-image/turbo')?.functions, ['image']);
  assert.deepEqual(reread.get('fal:fal-ai/z-image/turbo')?.strengths.chat, -1);
});

test('a removed media account drops its models; a stale stored row of a model no longer curated is not kept', async () => {
  const h = setup();
  h.accounts.upsert(account('acc_fal', 'fal'), false);
  await h.catalog.refresh({ force: true });
  h.db.run(`UPDATE models SET model = 'fal-ai/old-model', id = 'fal:fal-ai/old-model' WHERE id = 'fal:fal-ai/z-image/turbo'`);
  const fresh = new Catalog({ services: () => h.services, priors: Priors.empty() });
  fresh.rebuild();
  assert.equal(fresh.get('fal:fal-ai/old-model'), undefined);
  assert.ok(fresh.get('fal:fal-ai/z-image/turbo'));
  h.accounts.remove('acc_fal');
  fresh.rebuild();
  assert.deepEqual(fresh.list(), []);
});

test('review: a Groq key adds no Orpheus voice and no safety classifier – chat never lands on a guard model', async () => {
  const h = setup();
  h.accounts.upsert(account('acc_groq', 'groq'), false);
  h.engine('compatible').lists.set('groq', [
    listed('whisper-large-v3-turbo'), listed('openai/gpt-oss-120b'), listed('canopylabs/orpheus-v1-english'), listed('canopylabs/orpheus-arabic-saudi'),
    listed('meta-llama/llama-prompt-guard-2-22m'), listed('meta-llama/llama-prompt-guard-2-86m'), listed('openai/gpt-oss-safeguard-20b'),
  ]);
  await h.catalog.refresh({ force: true });
  assert.deepEqual(h.catalog.list().map((model) => model.id).sort(), ['groq:openai/gpt-oss-120b', 'groq:whisper-large-v3-turbo']);
  assert.equal(functionStatus(h.services, 'tts').choice, undefined, 'no speech model chosen');
  assert.equal(functionStatus(h.services, 'stt').choice?.modelId, 'groq:whisper-large-v3-turbo');
  assert.equal((await h.router.route({ agent: agent('ag_1'), mode: mode('chat') })).modelId, 'groq:openai/gpt-oss-120b');
  assert.deepEqual(sanitizeListing([listed('meta-llama/llama-guard-4-12b'), listed('orpheus_tts'), listed('llama-3.3-70b')]).map((model) => model.model), ['llama-3.3-70b']);
});
