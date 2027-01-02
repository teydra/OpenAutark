// Function models (FN1), guards found in review: family priors from the shipped priors file do not
// hide media variants; family priors and old stored rows never make a media specialist chat-
// routable; the automatic speech-to-text pick follows the router's money rule (free first, API
// keys only as spill-over unless routing.allowPaidFallback).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account, setup } from './harness.ts';
import { functionStatus } from '../../../src/runtime/models/functions.ts';
import type { EngineModel } from '../../../src/runtime/engines/types.ts';
const listed = (model: string): EngineModel => ({ model, name: model, efforts: [] });

test('automatic speech-to-text pick: free server before an API key, a chosen key first', async () => {
  const h = setup();
  h.accounts.upsert(account('acc_openai', 'openai'), false); // api_key
  h.accounts.upsert(account('acc_lan', 'compatible', { auth: 'none', baseUrl: 'http://192.168.1.20:8000/v1' }), false);
  h.engine('openai').lists.set('openai', [listed('gpt-4o-mini-transcribe')]);
  h.engine('compatible').lists.set('compatible', [listed('Systran/faster-whisper-large-v3')]);
  await h.catalog.refresh({ force: true });
  const cheaper = h.catalog.get('openai:gpt-4o-mini-transcribe')!.relCost!;
  assert.ok(cheaper < h.catalog.get('compatible:Systran/faster-whisper-large-v3')!.relCost!, 'the key model looks cheaper by list price');

  const stt = () => functionStatus(h.services, 'stt').choice;
  assert.deepEqual(stt(), { modelId: 'compatible:Systran/faster-whisper-large-v3', accountId: 'acc_lan', provider: 'compatible', model: 'Systran/faster-whisper-large-v3', source: 'auto' });
  h.settings.update({ routing: { allowPaidFallback: true } });
  assert.equal(stt()?.accountId, 'acc_lan', 'paid fallback allowed: free still comes first');
  // The model chosen in Settings runs on the connected key, also with paid use off.
  h.settings.update({ routing: { allowPaidFallback: false, stt: 'openai:gpt-4o-mini-transcribe' } });
  assert.deepEqual([stt()?.accountId, stt()?.source], ['acc_openai', 'settings']);
  // Nothing free left: the API key serves.
  h.settings.update({ routing: { stt: 'auto', image: 'auto', work: 'auto' } });
  h.accounts.upsert(account('acc_lan', 'compatible', { auth: 'none', baseUrl: 'http://192.168.1.20:8000/v1', enabled: false }), false);
  assert.equal(stt()?.accountId, 'acc_openai');
});
