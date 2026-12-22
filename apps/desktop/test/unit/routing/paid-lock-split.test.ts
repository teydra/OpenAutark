// 30.11.2026 (feedback 3EF84743): the reported case end to end – the Claude plan is at its limit, only a
// Codex CLI signed in with an API key is left, allowPaidFallback is false and a split part's turn runs. The real router, catalog and turn executor;
// recording engines. No paid start may happen: the part waits for a plan with the reason, and runs on one once it is free.
// 22.12.2026: a key the person entered as a model account is there to be used: it takes the part over with no second yes.
// Owns: these assertions only. Never: real engines, accounts, keys or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../context/fixture.ts';
import { account, setup as models } from '../models/harness.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import type { RuntimeServices, SplitService } from '../../../src/runtime/contracts.ts';
import type { SplitRunEnd } from '../../../src/runtime/contracts/splits.ts';
import type { Engine, EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { Account, EngineId } from '../../../src/shared/model/providers.ts';
import type { SplitGroupView, SplitTurn, SplitView } from '../../../src/shared/model/splits.ts';

const HOUR = 3_600_000;
const OPUS = 'claude:claude-opus-5-5';

async function world(allowPaidFallback: boolean, key: Partial<Account> = {}) {
  const f = fixture();
  const s = f.services;
  const m = models();
  m.accounts.upsert(account('acc_claude', 'claude', { plan: 'max' }), false);
  m.accounts.upsert(account('acc_key', 'codex', { plan: 'api', ...key }), false); // billed per use, not entered as a key here
  m.engine('claude').lists.set('claude', [{ model: 'claude-opus-5-5', name: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high'] }]);
  m.engine('codex').lists.set('codex', [{ model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts: ['low', 'medium', 'high'] }]);
  await m.catalog.refresh({ force: true });
  m.settings.update({ routing: { allowPaidFallback } as never });
  const reset = f.clock.now() + 3 * HOUR;
  // The Claude Max plan hits its 5-hour limit.
  m.accounts.upsert(account('acc_claude', 'claude', { plan: 'max', state: 'cooling', coolingUntil: reset, limits: { readAt: f.clock.now(), windows:[{ name: '5h', usedPercent: 100, resetsAt: reset, windowMinutes: 300 }] } }));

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
    spend: { record: () => {} },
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

test('the reported case: Claude Max at its limit, only a login billed per use left, a split turn – with allowPaidFallback false nothing paid starts and the part waits with the reason', async () => {
  const h = await world(false);
  const outcome = await h.run('run_split');
  assert.deepEqual(h.started, [], 'no engine run on any account');
  assert.equal(outcome.status, 'failed');
  assert.equal(h.ends.length, 1);
  assert.deepEqual([h.ends[0].status, h.ends[0].retryable, h.ends[0].wait], ['failed', true, true], 'it waits for a plan without using an attempt');
  assert.match(h.ends[0].error ?? '', /Waiting for Claude Opus 5\.5: no plan can run it now \(acc_claude used up until /);
});

test('the plan is free again: the same part runs on it, once', async () => {
  const h = await world(false);
  await h.run('run_first');
  h.clock.advance(3 * HOUR + 1000);
  h.m.clock.advance(3 * HOUR + 1000);
  const restored = h.m.accounts.get('acc_claude')!;
  h.m.accounts.upsert({ ...restored, state: 'ok', coolingUntil: undefined, limits: { readAt: h.clock.now(), windows: [{ name: '5h', usedPercent: 0, resetsAt: h.clock.now() + 5 * HOUR, windowMinutes: 300 }] } });
  const outcome = await h.run('run_again');
  assert.equal(outcome.status, 'done');
  assert.deepEqual(h.started, ['acc_claude']);
});

test('allowPaidFallback true keeps today\'s behaviour: the login takes the part over', async () => {
  const h = await world(true);
  const outcome = await h.run('run_split');
  assert.equal(outcome.status, 'done');
  assert.deepEqual(h.started, ['acc_key']);
});

test('a key the person entered takes the part over while paid use is off', async () => {
  const h = await world(false, { auth: 'api_key', plan: undefined, secretId: 'sec_1', personKey: 'sec_1' });
  const outcome = await h.run('run_entered');
  assert.equal(outcome.status, 'done');
  assert.deepEqual(h.started, ['acc_key']);
});

test('mixed plan/API credits are not permission to spend paid credits on a split', async () => {
  const h = await world(false, { credits: true });
  await h.run('run_mixed');
  assert.deepEqual(h.started, []);
  assert.match(h.ends[0]?.error ?? '', /paid_fallback_off/);
});

test('a split selected while paid use was on cannot dispatch after paid use is switched off', async () => {
  const h = await world(true);
  const old = h.s.engines.get.bind(h.s.engines);
  let picked = false;
  h.s.engines.get = (id) => {
    if (id === 'codex') {
      picked = true;
      h.m.settings.update({ routing: { allowPaidFallback: false } as never });
    }
    return old(id);
  };
  await h.run('run_cost_changed');
  assert.ok(picked);
  assert.deepEqual(h.started, []);
  assert.match(h.ends[0]?.error ?? '', /paid_fallback_off/);
});
