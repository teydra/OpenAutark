// Task 3.1.217 (11.12.2026): a free Gemini key written in settings.json for images only (providers.google.models[].uses
// ["image"]) makes images and never takes an agent's turn or a runtime decision on "auto" – the same rule media and realtime
// voice already keep (provider-entries.ts servesAuto), now in the router's pool and the prompt's model shortlist. An entry that
// declares no uses serves what its models make, as before; a Work model chosen on purpose runs all the same.
// Owns: these assertions only. Never: a network, a real model or a real settings file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account, agent, mode, setup } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { functionStatus } from '../../../src/runtime/models/functions.ts';
import { modelsFactsLine } from '../../../src/runtime/context/setup-facts.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const IMAGE = 'gemini-nano-banana-2.1';
const FLASH = 'gemini-3.8-flash';
const caps = { vision: true, tools: true, structuredOutput: true };
const PRIORS = Priors.parse({
  version: 'test-scoped-key', categories: {},
  models: [{ match: 'gemini-3.8-flash*', name: 'Gemini 3.8 Flash', tier: 'small', relCost: 0.02, caps, efforts: ['low', 'medium', 'high'], strengths: { chat: 0.5 } }],
});

/** Only a Google API key is connected, written as `providers.google`; paid use is allowed so the key itself may run. */
async function googleOnly(entry: object, work = 'auto') {
  const h = setup({ priors: PRIORS });
  h.settings.update({ providers: { google: entry }, routing: { allowPaidFallback: true, work } } as never);
  h.accounts.upsert(account('google', 'google'), false);
  h.engine('compatible').lists.set('google', [
    { model: FLASH, name: 'Gemini 3.8 Flash', efforts: ['low', 'medium', 'high'] },
    { model: IMAGE, name: IMAGE, efforts: [] },
  ]);
  await h.catalog.refresh({ force: true });
  h.addChat('ch_1', ['ag_1']);
  const services = h.services as unknown as RuntimeServices;
  return {
    ...h, services,
    work: () => h.router.route({ agent: agent('ag_1'), mode: mode('chat'), conversationId: 'ch_1' }),
    decide: () => h.router.route({ agent: agent(SYSTEM_ID), mode: mode('cheap-chat') }),
  };
}

const IMAGES_ONLY = { models: [{ id: IMAGE, uses: ['image'] }] };

test('a key kept to images makes images and takes no agent turn and no decision on auto', async () => {
  const h = await googleOnly(IMAGES_ONLY);
  assert.equal(functionStatus(h.services, 'image').choice?.modelId, `google:${IMAGE}`, 'media.image runs on it');
  await assert.rejects(h.work(), 'no Gemini model runs an agent turn');
  await assert.rejects(h.decide(), 'no Gemini model answers a runtime decision');
  assert.doesNotMatch(modelsFactsLine(h.services), /Gemini/, 'the prompt does not offer it as a work model');
});

test('without declared uses the key serves agent turns as before; a Work model chosen on purpose still runs', async () => {
  const plain = await googleOnly({});
  assert.match((await plain.work()).modelId, /^google:/);
  assert.match(modelsFactsLine(plain.services), /Gemini 3\.8 Flash/);
  const chosen = await googleOnly(IMAGES_ONLY, `google:${FLASH}`);
  const route = await chosen.work();
  assert.deepEqual([route.modelId, route.by], [`google:${FLASH}`, 'pin'], route.reason);
});

test('a model whose declared uses name work serves agent turns on auto', async () => {
  const h = await googleOnly({ models: [{ id: IMAGE, uses: ['image'] }, { id: FLASH, uses: ['work'] }] });
  assert.equal((await h.work()).modelId, `google:${FLASH}`);
  await assert.rejects(h.decide(), 'work does not include decisions');
});
