// A disabled account is excluded even while the model catalog is stale. A start model whose plan is switched off is no start model (normal routing, 11.12.2026); one that only waits keeps saying why it cannot run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missedChoice } from '../../../src/runtime/agents/route-line.ts';
import { account, agent, mode, setup } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import type { Effort } from '../../../src/shared/model/providers.ts';

const ALL: Effort[] = ['low', 'medium', 'high', 'xhigh'];
const caps = { vision: true, tools: true, structuredOutput: true };
const PRIORS = Priors.parse({
  version: 'test-disabled', categories: {},
  models: [
    { match: 'claude-opus-5-5*', name: 'Claude Opus 5.5', tier: 'frontier', relCost: 0.6, smarts: 94, caps, efforts: ALL, strengths: { chat: 0.4 } },
    { match: 'gpt-6.1-sol*', name: 'GPT-6.1 Sol', tier: 'frontier', relCost: 0.3, smarts: 93, caps, efforts: ALL, strengths: { chat: 0.4 } },
  ],
});

async function world() {
  const h = setup({ priors: PRIORS });
  h.accounts.upsert(account('acc_codex', 'codex'), false);
  h.accounts.upsert(account('acc_claude', 'claude'), false);
  h.engine('codex').lists.set('codex', [{ model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ALL, vision: true }]);
  h.engine('claude').lists.set('claude', [{ model: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ALL, vision: true }]);
  await h.catalog.refresh({ force: true });
  return h;
}
const off = (h: Awaited<ReturnType<typeof world>>) => h.accounts.upsert(account('acc_codex', 'codex', { enabled: false, state: 'disabled' }), false);

test('a disabled Codex plan cannot start a turn, even if the catalog still lists its models', async () => {
  const h = await world();
  off(h);
  h.settings.update({ routing: { work: 'codex' } });
  const route = await h.router.route({ agent: agent('ag_2'), mode: mode('chat') });
  assert.equal(route.accountId, 'acc_claude');
});

test('a start model whose plan is switched off is no start model: normal routing, nothing for a card to say it "did not run"; switched on again it runs', async () => {
  const h = await world();
  const modelId = 'codex:gpt-6.1-sol';
  const pinned = agent('ag_1', { modelPolicy: { pin: modelId } });
  off(h);
  for (const previous of [undefined, { modelId, effort: 'high' as const }]) {
    const decision = await h.router.route({ agent: pinned, mode: mode('chat'), ...(previous ? { previous, boundary: false } : {}) });
    assert.equal(decision.accountId, 'acc_claude');
    assert.notEqual(decision.by, 'fallback');
    assert.doesNotMatch(decision.reason, /pinned model unavailable/);
    assert.equal(missedChoice(decision), undefined);
  }
  assert.equal(pinned.modelPolicy?.pin, modelId, 'the choice itself stays');
  // review of #676 (SHOULD 1): nothing is replaced unseen – the log says which agent's start model was passed over
  assert.ok(h.infos.some((line) => /start model has no account switched on/.test(line.message) && line.data?.agentId === 'ag_1' && line.data?.pin === modelId));
  h.accounts.upsert(account('acc_codex', 'codex'), false);
  const recovered = await h.router.route({ agent: pinned, mode: mode('chat') });
  assert.equal(recovered.accountId, 'acc_codex');
});

test('a start model whose plan only waits (paused, signed out) still says it cannot run', async () => {
  const h = await world();
  const modelId = 'codex:gpt-6.1-sol';
  h.accounts.upsert(account('acc_codex', 'codex', { state: 'needs_login' }), false);
  const decision = await h.router.route({ agent: agent('ag_1', { modelPolicy: { pin: modelId } }), mode: mode('chat') });
  assert.equal(decision.accountId, 'acc_claude');
  assert.match(decision.reason, /pinned model unavailable/);
});
