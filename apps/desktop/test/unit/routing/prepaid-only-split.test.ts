// 09.12.2026 (task 3.4.47): the case Stanislaus asked for, end to end – allowPaidFallback false, a split part's turn, the real
// router, catalog and turn executor with recording engines (as routing/paid-lock-split.test.ts). An Anthropic key with plan
// credits whose organisation has no payment method (Account.prepaidOnly) waits while the Claude plan has quota, takes the
// part once the plan is used up, and a plain OpenAI key beside it never starts.
// Owns: these assertions only. Never: real engines, accounts, keys or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../context/fixture.ts';
import { account, setup as models } from '../models/harness.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import type { RuntimeServices, SplitService } from '../../../src/runtime/contracts.ts';
import type { SplitRunEnd } from '../../../src/runtime/contracts/splits.ts';
import type { Engine, EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { EngineId } from '../../../src/shared/model/providers.ts';
import type { SplitGroupView, SplitTurn, SplitView } from '../../../src/shared/model/splits.ts';

const HOUR = 3_600_000;
const OPUS = 'claude:claude-opus-5-5';

async function world(planUsedUp: boolean, prepaidOnly = true) {
  const f = fixture();
  const s = f.services;
  const m = models();
  m.accounts.upsert(account('acc_claude', 'claude', { plan: 'max' }), false);
  m.accounts.upsert(account('acc_key', 'openai'), false); // a stored pay-per-use key
  m.accounts.upsert(account('acc_prepaid', 'anthropic', { credits: true, prepaidOnly }), false); // the plan's API credits, no payment method
  m.engine('anthropic').lists.set('anthropic', [{ model: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high'] }]);
  m.engine('claude').lists.set('claude', [{ model: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high'] }]);
  m.engine('openai').lists.set('openai', [{ model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['low', 'medium', 'high'] }]);
  await m.catalog.refresh({ force: true });
  m.settings.update({ routing: { allowPaidFallback: false } as never });
  const reset = f.clock.now() + 3 * HOUR;
  // The Claude Max plan with quota left, or at its 5-hour limit.
  m.accounts.upsert(account('acc_claude', 'claude', planUsedUp
    ? { plan: 'max', state: 'cooling', coolingUntil: reset, limits: { readAt: f.clock.now(), windows: [{ name: '5h', usedPercent: 100, resetsAt: reset, windowMinutes: 300 }] } }
    : { plan: 'max', limits: { readAt: f.clock.now(), windows: [{ name: '5h', usedPercent: 20, resetsAt: reset, windowMinutes: 300 }] } }));

  const started: string[] = [];
  const engine = (id: EngineId) => ({
    id, caps: { sessions: false, dynamicTools: false, mcp: false, images: false, rebase: false, structured: false, ownTools: false },
    async run(input: EngineTurnInput): Promise<EngineTurnResult> {
      started.push(input.account.id);
      return { text: 'Part done.', stop: 'done', usage: { inputTokens: 10, outputTokens: 2 } };
    },
  }) as unknown as Engine;
  Object.assign(s, {
    router: m.router, accounts: m.accounts, catalog: m.catalog, engines: { get: engine },
    settings: { get: () => ({ ...m.settings.get(), profile: f.profile }), update: () => { throw new Error('read-only'); } },
    subconscious: {}, spend: { record: () => {} },
    tools: { get: () => undefined, specsFor: () => [], call: async () => ({ content: [{ type: 'text', text: 'ok' }] }) },
  });
  const agentId = f.vid.id;
  const chat = f.chats.create({ title: 'Launch video', agentIds: [agentId], createdBy: 'human' });
  s.runs.start({ id: 'run_parent', agentId, conversationId: chat.id, trigger: 'message' });
  s.runs.finish('run_parent', { status: 'done', endedAt: f.clock.now(), model: OPUS, effort: 'high', engine: 'claude' });
  const view: SplitView = { id: 'sp_1', groupId: 'sg_1', agentId, idx: 1, of: 1, title: 'Cut', brief: 'Cut the intro.', context: 'brief', after: [], worktree: false, status: 'running', attempts: 1, createdAt: 0, runs: 0 };
  const group: SplitGroupView = { id: 'sg_1', agentId, parentRunId: 'run_parent', conversationId: chat.id, thread: chat.id, goal: 'Cut the video', ultra: false, status: 'running', parts: 1, createdAt: 0, splits: [view] };
  const ends: SplitRunEnd[] = [];
  s.splits = {
    get: () => ({ split: view, group }), pendingResults: () => undefined, markGathered: () => {}, afterParentTurn: () => {},
    onSplitRunEnd: (_id: string, end: SplitRunEnd) => { ends.push(end); },
  } as unknown as SplitService;
  const split: SplitTurn = { splitId: 'sp_1', groupId: 'sg_1', idx: 1, of: 1, title: 'Cut', parentRunId: 'run_parent', parentThread: chat.id, parentConversationId: chat.id, context: 'brief', firstTurn: true };
  const run = (runId: string) => new TurnExecutor(() => s as RuntimeServices).execute({
    runId, agentId, reason: 'split', split, notes: [{ text: 'Your part: cut the intro.', at: 0 }],
    signal: new AbortController().signal, control: { lastSeq: 0, steeredSeq: 0 },
  });
  return { ...f, s, m, started, ends, run, reset };
}

test('the plan has quota: the part runs on the plan, the prepaid key waits', async () => {
  const h = await world(false);
  const outcome = await h.run('run_plan');
  assert.equal(outcome.status, 'done');
  assert.deepEqual(h.started, ['acc_claude']);
});

test('the plan is used up: the part runs on the prepaid credits, the pay-per-use key never starts', async () => {
  const h = await world(true);
  const outcome = await h.run('run_credits');
  assert.equal(outcome.status, 'done');
  assert.deepEqual(h.started, ['acc_prepaid']);
});

test('the same key without the mark stays locked: the part waits for the plan, as before', async () => {
  const h = await world(true, false);
  await h.run('run_unmarked');
  assert.deepEqual(h.started, []);
  assert.match(h.ends[0]?.error ?? '', /paid_fallback_off/);
});
