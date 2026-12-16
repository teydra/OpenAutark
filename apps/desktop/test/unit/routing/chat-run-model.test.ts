// 15.12.2026 (owner: "keine Modellwahl mehr … im Chat") – a chat carries no model, effort or temperature choice. Every turn in a
// chat, the one that answers the person's new line too, starts on the agent's own model (modelPolicy.pin), else on the rules;
// the agent's own model.set (a named model or effort) is what moves it.
// Owns: these assertions only. Never: real engines, accounts, timers or network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERSON_LINE, account, agent, mode, setup, type ChatLine } from '../models/harness.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import type { RouteRequest } from '../../../src/runtime/contracts.ts';
import type { Effort, EngineId } from '../../../src/shared/model/providers.ts';

const SOL = 'codex:gpt-6.1-sol';
const OPUS = 'claude:claude-opus-5-5';
const HAIKU = 'claude:claude-haiku-5-5';
const ALL: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const caps = { vision: true, tools: true, structuredOutput: true };
const PRIORS = Priors.parse({
  version: 'test-chat', categories: {},
  models: [
    { match: 'gpt-6.1-sol*', name: 'GPT-6.1 Sol', tier: 'frontier', relCost: 0.3, caps, efforts: ['low', 'medium', 'high', 'xhigh'], strengths: { chat: 0.4 } },
    { match: 'claude-opus-5-5*', name: 'Claude Opus 5.5', tier: 'frontier', relCost: 0.4, caps, efforts: ALL, strengths: { chat: 0.4 } },
    { match: 'claude-haiku-5-5*', name: 'Claude Haiku 5.5', tier: 'small', relCost: 0.03, caps, efforts: ['low', 'medium', 'high'], strengths: { chat: 0.4 } },
  ],
});
const ownOpus = agent('ag_1', { modelPolicy: { pin: OPUS } });

/** A Codex plan (Sol) and a Claude plan (Opus, Haiku); balanced. */
async function chatSetup() {
  const h = setup({ priors: PRIORS });
  h.accounts.upsert(account('acc_codex', 'codex'), false);
  h.accounts.upsert(account('acc_claude', 'claude'), false);
  h.accounts.candidates = (engine: EngineId, model?: string) => selectCandidates(h.accounts.accounts, engine, h.clock.now(), model);
  const listed = (model: string, name: string) => ({ model, name, efforts: PRIORS.forModel(model)?.efforts ?? ALL });
  h.engine('codex').lists.set('codex', [listed('gpt-6.1-sol', 'GPT-6.1 Sol')]);
  h.engine('claude').lists.set('claude', [listed('claude-opus-5-5', 'Claude Opus 5.5'), listed('claude-haiku-5-5', 'Claude Haiku 5.5')]);
  await h.catalog.refresh({ force: true });
  const route = (conversationId: string, patch: Partial<RouteRequest> = {}) => h.router.route({ agent: ownOpus, mode: mode('chat'), conversationId, ...patch });
  return { ...h, route };
}

test('a chat run uses the agent\'s model: the turn answering the person and the agent\'s other turns start on its own model', async () => {
  const h = await chatSetup();
  const agentLine: ChatLine[] = [{ authorKind: 'agent', kind: 'text' }];
  for (const [id, lines] of [['ch_person', PERSON_LINE], ['ch_quiet', []], ['ch_agent', agentLine]] as Array<[string, ChatLine[]]>) {
    h.addChat(id, ['ag_1'], {}, lines);
    const turn = await h.route(id);
    assert.deepEqual([turn.modelId, turn.by], [OPUS, 'pin'], id);
    assert.match(turn.reason, /^my model/, id);
  }
});

test("without a model of its own the person's line runs on the rules (the strongest model)", async () => {
  const h = await chatSetup();
  h.addChat('ch_1', ['ag_1'], {}, PERSON_LINE);
  const turn = await h.route('ch_1', { agent: agent('ag_1') });
  assert.equal(turn.by, 'rules', turn.reason);
});

test('what moves a turn off my model is a model or effort named for it (model.set, a part, a preview)', async () => {
  const h = await chatSetup();
  h.addChat('ch_1', ['ag_1'], {}, PERSON_LINE);
  const named = await h.route('ch_1', { model: HAIKU, effort: 'low' });
  assert.deepEqual([named.modelId, named.effort, named.by], [HAIKU, 'low', 'pin']);
  const live = await h.route('ch_1', { on: SOL });
  assert.deepEqual([live.modelId, live.by], [OPUS, 'pin'], 'the model the session is on never wins over mine');
});
