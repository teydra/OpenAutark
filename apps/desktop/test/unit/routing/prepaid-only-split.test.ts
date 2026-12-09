// 09.12.2026 (task 3.4.47): the case Stanislaus asked for, end to end – allowPaidFallback false, a split part's turn, the real
// router, catalog and turn executor with recording engines (as routing/paid-lock-split.test.ts). An Anthropic key with plan
// credits whose organisation has no payment method (Account.prepaidOnly) waits while the Claude plan has quota, takes the
// part once the plan is used up, and a plain OpenAI key beside it never starts.
// Owns: these assertions only. Never: real engines, accounts, keys or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../context/fixture.ts';
import { account, mode, setup as models } from '../models/harness.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { AccountGate } from '../../../src/runtime/agents/dispatch-gate.ts';
import { PREPAID_QUOTA_MAX_AGE_MS } from '../../../src/runtime/accounts/paid-lock.ts';
import { mergeLimits, normalizeClaudeUsage, normalizeCodexLimits, parseClaudeRateLimitEvent } from '../../../src/runtime/accounts/limits.ts';
import { AnthropicEngine } from '../../../src/runtime/engines/http/anthropic.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import type { RuntimeServices, SplitService } from '../../../src/runtime/contracts.ts';
import type { SplitRunEnd } from '../../../src/runtime/contracts/splits.ts';
import type { Engine, EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { Account, EngineId } from '../../../src/shared/model/providers.ts';
import type { SplitGroupView, SplitTurn, SplitView } from '../../../src/shared/model/splits.ts';

const HOUR = 3_600_000;
const OPUS = 'claude:claude-opus-5-5';

const claudeUsage = (used: number, now: number, reset: number) => normalizeClaudeUsage({
  rate_limits_available: true, rate_limits: { five_hour: { utilization: used, resets_at: new Date(reset).toISOString() } },
}, now).limits!;

async function world(planUsedUp: boolean, prepaidOnly = true, testSend = false) {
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
  const readPlan = (used: number, patch: Partial<Account> = {}) => m.accounts.upsert(account('acc_claude', 'claude', {
    plan: 'max', ...(used === 100 ? { state: 'cooling', coolingUntil: reset } : {}),
    limits: claudeUsage(used, f.clock.now(), reset), ...patch,
  }));
  readPlan(planUsedUp ? 100 : 20);

  let afterCredentialRead: (() => void) | undefined;
  let entered = 0;
  let sent = 0;
  const anthropic = new AnthropicEngine({
    apiKey: async () => { entered++; await Promise.resolve(); afterCredentialRead?.(); return 'fixture-key'; },
    fetch: async () => {
      sent++;
      return new Response('data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\ndata: {"type":"message_stop"}\n\n', { headers: { 'content-type': 'text/event-stream' } });
    },
  });

  const started: string[] = [];
  const engine = (id: EngineId) => testSend && id === 'anthropic' ? anthropic : ({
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
  const route = () => m.router.route({ agent: f.vid, mode: mode('chat') });
  const gate = new AccountGate(() => s, () => {});
  return { ...f, s, m, started, ends, run, reset, readPlan, route, gate,
    duringCredentialRead: (fn: () => void) => { afterCredentialRead = fn; },
    http: () => ({ entered, sent }),
  };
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

test('the actual HTTP adapter sends after proof; quota returning during credential lookup prevents even the first POST', async () => {
  const valid = await world(true, true, true);
  assert.equal(valid.gate.usable(valid.vid.id), true);
  assert.equal((await valid.route()).accountId, 'acc_prepaid');
  assert.equal((await valid.run('run_http')).status, 'done');
  assert.deepEqual(valid.http(), { entered: 1, sent: 1 });

  const race = await world(true, true, true);
  race.duringCredentialRead(() => race.readPlan(20)); // after initial dispatch check, before the HTTP request
  await race.run('run_return');
  assert.deepEqual(race.http(), { entered: 1, sent: 0 });
  assert.equal((await race.route()).accountId, 'acc_claude');

  const rotated = await world(true, true, true);
  rotated.duringCredentialRead(() => rotated.m.accounts.upsert({
    ...rotated.m.accounts.get('acc_prepaid')!, secretId: 'rotated-fixture-key',
  }));
  await rotated.run('run_rotated');
  assert.equal(rotated.http().sent, 0, 'the credential loaded for a replaced account must not be sent');
});

test('both router and wake gate keep the prepaid exception shut on unknown and non-quota failures', async (t) => {
  for (const [label, patch] of Object.entries<(h: Awaited<ReturnType<typeof world>>) => Partial<Account>>({
    'generic cooldown': () => ({ limits: undefined }),
    'no reset': (h) => ({ limits: normalizeClaudeUsage({
      rate_limits_available: true, rate_limits: { five_hour: { utilization: 100 } },
    }, h.clock.now()).limits }),
    'untagged legacy window': (h) => ({ limits: { ...claudeUsage(100, h.clock.now(), h.reset), accountWideReadAt: undefined } }),
    'needs login': () => ({ state: 'needs_login' }),
    'provider error': () => ({ state: 'error' }),
    'no enabled plan': () => ({ state: 'disabled', enabled: false }),
    'stale flag': (h) => ({ limits: { ...claudeUsage(100, h.clock.now(), h.reset), stale: true } }),
    'stale wide reading merged with a fresh scoped one': (h) => ({
      limits: mergeLimits(claudeUsage(100, h.clock.now() - PREPAID_QUOTA_MAX_AGE_MS - 1, h.reset),
        parseClaudeRateLimitEvent({ rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day_opus', resetsAt: h.reset / 1000 } }, h.clock.now()).limits!),
    }),
    'expired window': (h) => ({ limits: claudeUsage(100, h.clock.now(), h.clock.now()) }),
    'known model-only quota': (h) => ({
      limits: parseClaudeRateLimitEvent({ rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day_opus', resetsAt: h.reset / 1000 } }, h.clock.now()).limits,
    }),
    'unknown model-only quota': (h) => ({
      limits: parseClaudeRateLimitEvent({ rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day_new_model', resetsAt: h.reset / 1000 } }, h.clock.now()).limits,
    }),
  })) {
    await t.test(label, async () => {
      const h = await world(true);
      h.readPlan(100, patch(h));
      assert.equal(h.gate.usable(h.vid.id), false);
      await assert.rejects(h.route());
      await h.run('run_blocked');
      assert.deepEqual(h.started, []);
    });
  }
});

test('request eligibility uses the full catalog, across providers, not model-name or executable-seat overlap', async () => {
  const h = await world(true);
  h.m.engine('codex').lists.set('codex', [{ model: 'gpt-6-luna', name: 'GPT-6 Luna', efforts: ['medium'] }]);
  const codex = account('acc_codex', 'codex', { state: 'cooling', coolingUntil: h.reset });
  h.m.accounts.upsert(codex);
  await h.m.catalog.refresh({ force: true });
  await assert.rejects(h.route(), 'a cooling plan without quota data still applies to an ordinary chat');
  const vision = await h.m.router.route({ agent: h.vid, mode: mode('chat'), needs: { vision: true } });
  assert.equal(vision.accountId, 'acc_prepaid', 'the listed non-vision plan cannot satisfy this request');
  const exhausted = normalizeCodexLimits({ rateLimitsByLimitId: { codex: { primary: {
    usedPercent: 100, windowDurationMins: 300, resetsAt: h.reset / 1000,
  } } } }, h.clock.now());
  h.m.accounts.upsert({ ...codex, limits: exhausted });
  assert.equal((await h.route()).accountId, 'acc_prepaid', 'both plans explicitly exhausted');
  h.m.accounts.upsert({ ...codex, state: 'error', limits: exhausted });
  await assert.rejects(h.route(), 'a failing plan remains in the proof even if its model is unavailable');
});

test('an unnameable Codex bucket cannot exhaust a healthy primary plan or send a prepaid POST', async () => {
  const h = await world(true, true, true);
  h.m.engine('codex').lists.set('codex', [{ model: 'gpt-6-luna', name: 'GPT-6 Luna', efforts: ['medium'] }]);
  const bucket = (usedPercent: number) => ({ primary: {
    usedPercent, windowDurationMins: 300, resetsAt: Math.floor(h.reset / 1000),
  } });
  const limits = normalizeCodexLimits({ rateLimitsByLimitId: { codex: bucket(4), _: bucket(100) } }, h.clock.now());
  h.m.accounts.upsert(account('acc_codex', 'codex', { limits }));
  await h.m.catalog.refresh({ force: true });
  assert.equal((await h.run('run_codex_unknown_bucket')).status, 'done');
  assert.equal(h.http().sent, 0, 'real Anthropic adapter never POSTs while the Codex plan has quota');
  assert.equal((await h.route()).accountId, 'acc_codex');
});

test("an employee's company scope cannot use the employee's personal prepaid key at routing or HTTP dispatch", async () => {
  const scoped = await world(true, true, true);
  const markEmployer = (db: typeof scoped.s.db) => {
    const kv = new KvRepo(db);
    kv.set('sync.origin', 'accounts/acc_claude', 'dev_company', 1);
    kv.set('sync.origin', `agents/${scoped.vid.id}`, 'dev_company', 1);
  };
  markEmployer(scoped.m.db);
  markEmployer(scoped.s.db);
  assert.equal(scoped.gate.usable(scoped.vid.id), false);
  await assert.rejects(scoped.route());
  await scoped.run('run_company_route');
  assert.deepEqual(scoped.http(), { entered: 0, sent: 0 });

  const race = await world(true, true, true);
  race.duringCredentialRead(() => markEmployer(race.s.db));
  await race.run('run_company_send');
  assert.deepEqual(race.http(), { entered: 1, sent: 0 });
});
