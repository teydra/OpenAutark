// 31.12.2026: a part given "codex:<model>" whose plan had no quota left ran on a pay-per-use key that offers the same model,
// and its result said only "asked for"; one on the plain name ran on the key kept for live video, to that key's limit.
// A model chosen from a plan goes to a key only when no strong plan model can stand in, and says so. A key kept to other uses
// runs only what names its own model id.
// Owns: these assertions only. Never: real engines, accounts, keys or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { T0, account, agent, entered, mode, setup } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { workModel } from '../../../src/runtime/agents/next-route.ts';
import { pinFor } from '../../../src/runtime/tools/builtin/agent-pin.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { servesAuto } from '../../../src/shared/model/provider-entries.ts';
import type { Effort } from '../../../src/shared/model/providers.ts';

const DAY = 86_400_000;
const ASTRA = 'gpt-6.3-astra';
const LUNA = 'gpt-6-luna';
const OPUS = 'claude-opus-5-6';
const NAME = 'GPT-6.3 Astra';
const EFFORTS: Effort[] = ['low', 'medium', 'high'];
const caps = { vision: true, tools: true, structuredOutput: true };
const prior = (model: string, name: string, tier: string, relCost: number) => ({ match: `${model}*`, name, tier, relCost, caps, efforts: EFFORTS, strengths: { chat: 0.5 } });
const PRIORS = Priors.parse({
  version: 'test-plan-stays-plan', categories: {},
  models: [prior(ASTRA, NAME, 'frontier', 0.5), prior(OPUS, 'Claude Opus 5.6', 'frontier', 0.5), prior(LUNA, 'GPT-6 Luna', 'small', 0.05)],
});
const week = (usedPercent: number) => ({ limits: { readAt: T0, windows: [{ name: 'week', windowMinutes: 10080, usedPercent, resetsAt: T0 + 6 * DAY }] } });
const usedUp = { ...week(100), state: 'cooling' as const, coolingUntil: T0 + 6 * DAY };
const row = (model: string, name: string) => ({ model, name, efforts: EFFORTS });

/** An entry as it stands for a key kept to live video: one model with a use, one without, Astra offered but not listed. */
const KEPT = { openai: { name: 'OpenAI (live video in calls)', models: [{ id: 'gpt-live-1.2', uses: ['voice'] }, { id: LUNA }] } };

/** Codex has Astra but its week is used up, a second Codex login offers only Luna, and a key has both. */
async function world(options: { paid?: boolean; claude?: boolean; second?: boolean; kept?: boolean; codex?: boolean } = {}) {
  const h = setup({ priors: PRIORS });
  h.settings.update({ routing: { allowPaidFallback: options.paid !== false }, ...(options.kept ? { providers: KEPT } : {}) } as never);
  if (options.codex !== false) h.accounts.upsert(account('acc_codex', 'codex', usedUp), false);
  if (options.second) h.accounts.upsert(account('acc_second', 'codex', week(10)), false);
  if (options.claude !== false) h.accounts.upsert(account('acc_claude', 'claude', week(10)), false);
  h.accounts.upsert(entered('openai', 'openai'), false);
  h.engine('codex').lists.set('codex', [row(ASTRA, NAME), ...(options.second ? [row(LUNA, 'GPT-6 Luna')] : [])]);
  h.engine('openai').lists.set('openai', [row(ASTRA, NAME), row(LUNA, 'GPT-6 Luna')]);
  h.engine('claude').lists.set('claude', [row(OPUS, 'Claude Opus 5.6')]);
  await h.catalog.refresh({ force: true });
  if (options.second) { // each login serves its own models, as the logins' own lists say
    const list = h.catalog.list().map((model) => (model.id === `codex:${ASTRA}` ? { ...model, accounts: ['acc_codex'] } : model.id === `codex:${LUNA}` ? { ...model, accounts: ['acc_second'] } : model));
    h.catalog.list = () => list;
    h.catalog.get = (id: string) => list.find((model) => model.id === id);
  }
  const route = (model: string) => h.router.route({ agent: agent('ag_1'), mode: mode('chat'), model });
  const pinned = (pin: string) => h.router.route({ agent: agent('ag_2', { modelPolicy: { pin } }), mode: mode('chat') });
  return { h, route, pinned };
}

for (const paid of [true, false]) {
  const word = `(paid use ${paid ? 'on' : 'off'})`;
  for (const named of [`codex:${ASTRA}`, NAME, ASTRA]) {
    test(`"${named}" with its plan used up goes to another plan's model, not to the key that has it too ${word}`, async () => {
      const { route, pinned } = await world({ paid });
      for (const got of [await route(named), await pinned(named)]) {
        assert.deepEqual([got.modelId, got.accountId, got.standIn], [`claude:${OPUS}`, 'acc_claude', true], got.reason);
        assert.match(got.reason, /^GPT-6\.3 Astra cannot run now \(.+\) – Claude Opus 5\.6 stands in$/);
      }
    });
  }

  test(`no other plan can run anything: the same model on the entered key, and it says "billed per use" ${word}`, async () => {
    const { route } = await world({ paid, claude: false });
    const got = await route(`codex:${ASTRA}`);
    assert.deepEqual([got.modelId, got.accountId, got.standIn], [`openai:${ASTRA}`, 'openai', true], got.reason);
    assert.match(got.reason, /^GPT-6\.3 Astra cannot run on a plan now \(.+\) – GPT-6\.3 Astra stands in, billed per use$/);
  });

  test(`only a weak plan model is left: the strong model on the entered key goes before it ${word}`, async () => {
    const { route } = await world({ paid, claude: false, second: true });
    const got = await route(`codex:${ASTRA}`);
    assert.equal(got.accountId, 'openai', got.reason);
    assert.match(got.reason, /, billed per use$/);
  });

  test(`a key kept to live video takes no turn, whatever the choice, unless its own model id is named ${word}`, async () => {
    const weak = await world({ paid, claude: false, second: true, kept: true });
    for (const named of [`codex:${ASTRA}`, NAME, ASTRA]) {
      const got = await weak.route(named);
      assert.deepEqual([got.modelId, got.accountId], [`codex:${LUNA}`, 'acc_second'], `${named}: ${got.reason}`);
    }
    const none = await world({ paid, claude: false, kept: true });
    for (const named of [`codex:${ASTRA}`, NAME, 'GPT-6 Luna']) {
      await assert.rejects(none.route(named), /Waiting for/, named);
      await assert.rejects(none.pinned(named), /Waiting for/, named);
    }
    const only = await world({ paid, codex: false, claude: false, kept: true });
    for (const model of [ASTRA, LUNA]) {
      const got = await only.route(`openai:${model}`);
      assert.deepEqual([got.modelId, got.accountId], [`openai:${model}`, 'openai'], got.reason);
    }
  });
}

test('with paid use on, the key\'s own id still runs on the key', async () => {
  const { route } = await world();
  const got = await route(`openai:${ASTRA}`);
  assert.deepEqual([got.accountId, got.standIn, got.reason], ['openai', undefined, 'asked for']);
});

test('nothing chosen: a session does not go on by itself on a key kept to other uses', async () => {
  const { h } = await world({ kept: true });
  const got = await h.router.route({ agent: agent('ag_1'), mode: mode('chat'), on: `openai:${ASTRA}` });
  assert.equal(got.accountId, 'acc_claude', got.reason);
});

test('a name is stored as the plan\'s copy; one that only a kept key offers says which id opens it', async () => {
  const { h } = await world();
  assert.equal((workModel(h.services, NAME) as { id: string }).id, `codex:${ASTRA}`);
  const kept = await world({ codex: false, kept: true });
  const say = /^GPT-6\.3 Astra is offered only by a key kept to other uses\. Its own id, openai:gpt-6\.3-astra, runs on that key, billed per use\.$/;
  assert.match(String(workModel(kept.h.services, NAME)), say);
  const ctx = { services: kept.h.services } as unknown as ToolContext;
  assert.match(((await pinFor(ctx, NAME)) as { error: string }).error, say);
  assert.equal(((await pinFor(ctx, `openai:${ASTRA}`)) as { pin?: string }).pin, `openai:${ASTRA}`);
  assert.equal((workModel(kept.h.services, `openai:${ASTRA}`) as { id: string }).id, `openai:${ASTRA}`);
});

test('the kept key still serves its own use', () => {
  assert.equal(servesAuto({ id: 'openai' }, KEPT as never, 'voice', 'gpt-live-1.2'), true);
  for (const model of [ASTRA, LUNA, 'gpt-live-1.2']) assert.equal(servesAuto({ id: 'openai' }, KEPT as never, 'work', model), false, model);
});
