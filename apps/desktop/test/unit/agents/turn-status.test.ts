// RT5: a turn on another model than my last one says why – B-083: "<Agent> → <model> · <effort> – <first reason>" (at most 120
// characters): its start model, and a failover (limit or outage of the model before; the same model on another account names no
// account); the agent reads the same line in its delta. Judged against my last done turn; a first turn is none.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { STATUS_MAX, capText, failoverText, switchText } from '../../../src/runtime/agents/switch-line.ts';
import { renderMessages } from '../../../src/runtime/context/render.ts';
import type { RouteRequest } from '../../../src/runtime/contracts.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { ModelInfo, RouteDecision } from '../../../src/shared/model/providers.ts';
import { account, standardSetup } from '../models/harness.ts';
import { setup } from './fixture.ts';

const LIMIT: EngineTurnResult = { text: '', stop: 'limit', error: { code: 'rate_limited', message: 'The usage limit of this account was reached.' } };
const planLimits = { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 10 }], readAt: 0 };

async function planSetup() {
  const h = await standardSetup();
  for (const id of ['acc_codex', 'acc_claude']) h.accounts.upsert({ ...h.accounts.get(id)!, limits: { ...planLimits, readAt: h.clock.now() } });
  return h;
}

const OUTAGE: EngineTurnResult = { text: '', stop: 'error', error: { code: 'unavailable', message: 'The provider is overloaded. Retry later.' } };

/** The turn fixture with catalog entries and accounts of the routing harness, and a scripted router. */
async function switchSetup(route: (request: RouteRequest) => RouteDecision) {
  const routing = await planSetup();
  const h = setup();
  const known = new Map<string, ModelInfo>(routing.catalog.list().map((model) => [model.id, model]));
  const accounts = new Map([h.account, account('acc_codex', 'codex', { limits: planLimits }), account('acc_claude_2', 'claude', { label: 'hello@example.com', limits: planLimits })].map((item) => [item.id, item]));
  Object.assign(h.services, {
    router: { route: async (request: RouteRequest) => route(request) },
    catalog: { get: (id: string) => known.get(id) },
    accounts: { get: (id: string) => accounts.get(id), updateLimits: () => {}, markLimited: () => true, markUnavailable: () => false },
  });
  const lines = () => h.chats.messages(h.chat.id).filter((message) => message.meta.status?.type === 'model_switched');
  const agentSees = () => renderMessages({ services: h.services, agentId: h.tom.id, humanName: 'Sam', zone: 'UTC', now: Date.now() }, h.chats.messages(h.chat.id), { images: false }).lines;
  return { h, routing, lines, agentSees, run: (runId = 'run_1') => new TurnExecutor(() => h.services).execute(h.request({ runId })) };
}

test("a start model the person set since my last turn: the turn that moves onto it gets the line, the turns on it after that none", async () => {
  const OPUS = 'claude:claude-opus-5-5';
  const pin: RouteDecision = { modelId: OPUS, engine: 'claude', accountId: 'acc_claude', effort: 'high', category: 'chat', reason: 'my start model · chat', by: 'pin', alternatives: [] };
  const s = await switchSetup(() => pin);
  s.h.org.add({ ...s.h.tom, modelPolicy: { pin: OPUS, pinBy: { name: 'Sam', at: 2_000 } } });
  s.h.runs.push({ id: 'run_0', agentId: s.h.tom.id, conversationId: s.h.chat.id, model: 'codex:gpt-6.1-sol', effort: 'medium', status: 'done', startedAt: 1_000 });
  await s.run('run_1');
  const [line] = s.lines();
  assert.equal(line?.body, 'Tom → Claude Opus 5.5 · high – my start model');
  assert.equal(line?.silent, true, 'still a quiet line');
  assert.deepEqual(line?.meta.status?.details, { from: 'codex:gpt-6.1-sol', to: OPUS, effort: 'high', reason: pin.reason, by: 'pin' });
  assert.ok(s.agentSees().some((seen) => seen.endsWith(`] · ${line?.body}`)), 'the agent sees the same text in its delta');

  // The next turn on it: nothing changed, nothing to say.
  s.h.runs.unshift({ id: 'run_1', agentId: s.h.tom.id, conversationId: s.h.chat.id, model: OPUS, effort: 'high', status: 'done', startedAt: 3_000 });
  await s.run('run_2');
  assert.equal(s.lines().length, 1);
});

test('failover: the line names the model that hit its limit or is unavailable, never an account label', async () => {
  const sol: RouteDecision = { modelId: 'codex:gpt-6.1-sol', engine: 'codex', accountId: 'acc_codex', effort: 'medium', category: 'coding', reason: 'coding · strongest fit', by: 'rules', alternatives: [] };
  const opus: RouteDecision = { ...sol, modelId: 'claude:claude-opus-5-5', engine: 'claude', accountId: 'acc_claude', effort: 'high' };
  for (const [result, why] of [[LIMIT, 'GPT-6.1 Sol hit its usage limit'], [OUTAGE, 'GPT-6.1 Sol is unavailable right now']] as const) {
    const s = await switchSetup((request) => (request.exclude?.includes('acc_codex') ? opus : sol));
    s.h.state.script = async (input) => (input.account.id === 'acc_codex' ? result : { text: 'Done.', stop: 'done' });
    const outcome = await s.run();
    assert.equal(outcome.status, 'done', why);
    const lines = s.lines();
    assert.equal(lines.length, 1, why);
    assert.equal(lines[0].body, `Tom → Claude Opus 5.5 · high – ${why}`);
    assert.equal((lines[0].meta.status?.details as { reason: string }).reason, result === LIMIT ? 'limit' : 'unavailable');
    assert.match(lines[0].body, /limit|unavailable/);
  }

  // The same model on a second plan: "another account", no label (it may hold an e-mail address).
  const first: RouteDecision = { ...opus, accountId: 'acc_claude', effort: 'medium' };
  const s = await switchSetup((request) => (request.exclude?.includes('acc_claude') ? { ...first, accountId: 'acc_claude_2' } : first));
  s.h.state.script = async (input) => (input.account.id === 'acc_claude' ? LIMIT : { text: 'Done.', stop: 'done' });
  await s.run();
  const [line] = s.lines();
  assert.equal(line.body, 'Tom → another account · Claude Opus 5.5 · medium – the first one hit its usage limit');
  assert.ok(!line.body.includes('hello@example.com'));
});

test('the text is capped at 120 characters at a word boundary', () => {
  const long = switchText('Tom', { modelName: 'Claude Opus 5.5', effort: 'high' }, `GPT-6.1 Sol is weak at ${'very long category words '.repeat(8)}`);
  assert.ok(long.length <= STATUS_MAX, `${long.length} characters`);
  assert.ok(long.endsWith('…'));
  assert.ok(long.startsWith('Tom → Claude Opus 5.5 · high – GPT-6.1 Sol is weak at very long'));
  assert.ok(!/\s…$/.test(long), 'no space before the ellipsis');
  const name = 'x'.repeat(200);
  assert.equal(switchText('Tom', { modelName: name, effort: 'low' }).length, STATUS_MAX, 'one unbroken word is cut hard');
  assert.equal(capText('  short   text '), 'short text');
});
