// RT5: routing.preview answers what the chat's next turn runs on – like a turn it stays on the model the live session is on
// while the agent has none of its own; a chat's model choice never routes (13.11.2026); `ignorePin` leaves the agent's own
// pin out without a chat; without a session it is the best connected model.
// Real router and catalog (models harness), fake run journal and modes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HandlerTable, allowedScope, secureScope } from '../../../src/runtime/rpc/table.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import type { Run } from '../../../src/shared/model/runs.ts';
import type { RouteDecision } from '../../../src/shared/model/providers.ts';
import { agent, mode, standardSetup } from '../models/harness.ts';

const VERA = 'ag_vera00000001';
const SOL = 'codex:gpt-6.1-sol';
const LUNA = 'codex:gpt-6-luna';
const OPUS = 'claude:claude-opus-5-5';

const run = (id: string, conversationId: string, model: string, effort: Run['effort'], by = 'rules'): Run =>
  ({ id, agentId: VERA, conversationId, trigger: 'message', model, effort, status: 'done', route: { reason: '', by, category: 'chat' } }) as Run;

async function previewSetup(runs: Run[]) {
  const h = await standardSetup();
  const vera = agent(VERA, { mode: 'chat' });
  h.agents.set(VERA, vera);
  const services = h.services as unknown as Record<string, unknown>;
  services.modes = { get: (key: string) => mode(key) };
  services.runs = { list: (agentId: string) => runs.filter((entry) => entry.agentId === agentId) }; // newest first
  const table = new HandlerTable();
  registerProviders(table);
  const preview = async (params: Record<string, unknown>): Promise<RouteDecision> => {
    const entry = table.get('routing.preview')!;
    assert.ok(allowedScope(entry.rule, { kind: 'owner' }));
    const ctx = { scope: { kind: 'owner' }, services: h.services, extras: {} as RpcExtras, topics: new Set<string>(), signal: new AbortController().signal, secure: secureScope({ kind: 'owner' }) } as unknown as HandlerContext;
    return entry.handler({ agentId: VERA, ...params } as never, ctx) as Promise<RouteDecision>;
  };
  /** What the chat's next turn routes on (agents/turn-prepare.ts: the chat, the model I am on and whether my context starts anew). */
  const turn = (conversationId: string) => {
    const live = new SessionStore(h.db).newest(VERA, 'main');
    return h.router.route({ agent: vera, conversationId, mode: mode('chat'), ...(live ? { on: live.model } : {}) });
  };
  /** Vera's live session on `model` (what turn-finish leaves). */
  const session = (model: string) => new SessionStore(h.db).save({ agentId: VERA, conversationId: 'main', engine: 'codex', ref: 'ses_1', generation: 1, cursorSeq: 0, model, updatedAt: h.clock.now() });
  return { ...h, vera, preview, turn, session };
}

test('the model my session is on continues in the preview like in the turn; without a session it is the best connected one', async () => {
  const h = await previewSetup([]);
  h.session(LUNA);
  h.addChat('ch_main', [VERA]);
  const main = await h.preview({ conversationId: 'ch_main' });
  assert.deepEqual([main.modelId, main.by], [LUNA, 'previous']);
  const next = await h.turn('ch_main');
  assert.deepEqual([main.modelId, main.effort, main.by], [next.modelId, next.effort, next.by], 'the caption names what the turn runs on');

  new SessionStore(h.db).remove(VERA, 'main', 'codex');
  const fresh = await h.preview({ conversationId: 'ch_main' });
  assert.deepEqual([fresh.modelId, fresh.by], [OPUS, 'rules']);
  const then = await h.turn('ch_main');
  assert.deepEqual([fresh.modelId, fresh.effort, fresh.by], [then.modelId, then.effort, then.by]);
});
test('a chat with a suggestion: the preview is what runs – the chat\'s choice never routes (13.11.2026), its last run continues', async () => {
  const h = await previewSetup([run('run_1', 'ch_chip', LUNA, 'low', 'pin')]);
  h.session(LUNA);
  h.addChat('ch_chip', [VERA], { modelHints: { [VERA]: OPUS }, efforts: { [VERA]: 'max' } });
  const plain = await h.preview({ conversationId: 'ch_chip' });
  const auto = await h.preview({ conversationId: 'ch_chip', ignorePin: true });
  assert.deepEqual([plain.modelId, plain.by], [LUNA, 'previous'], 'not the suggested Opus');
  assert.notEqual(plain.effort, 'max');
  assert.deepEqual([auto.modelId, auto.effort, auto.by], [plain.modelId, plain.effort, plain.by], 'in a chat ignorePin changes nothing');
  const next = await h.turn('ch_chip');
  assert.deepEqual([plain.modelId, plain.effort, plain.by], [next.modelId, next.effort, next.by]);
});

test('an agent pinned to a model: without a chat, ignorePin names what its unpinned option would run (B-072)', async () => {
  const h = await previewSetup([]);
  h.agents.set(VERA, { ...h.vera, modelPolicy: { pin: OPUS } });
  const pinned = await h.preview({});
  assert.deepEqual([pinned.modelId, pinned.by], [OPUS, 'pin'], 'the agent\'s pin answers');
  const unpinned = await h.preview({ ignorePin: true });
  assert.deepEqual([unpinned.modelId, unpinned.by], [OPUS, 'rules'], 'the agent page\'s unpinned option shows a model, not the pin');
});

test('ignorePin is a boolean; unknown keys are refused', async () => {
  const h = await previewSetup([]);
  await assert.rejects(h.preview({ conversationId: 'ch_x', ignorePin: 'yes' }));
  await assert.rejects(h.preview({ previous: { modelId: OPUS, effort: 'max' } }), 'a caller cannot inject the previous choice');
});
