// 2.1.112: an agent never hangs on a model without a plan. The chosen model cannot run (its plan is signed out, gone or
// used up for hours): the turn runs at once on a connected one, says so, and goes back by itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { choose } from '../../../src/runtime/routing/router.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { createPolicyApi } from '../../../src/runtime/routing/policies.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { AccountLimits } from '../../../src/shared/model/providers.ts';
import type { RouteRequest } from '../../../src/runtime/contracts.ts';
import type { EngineModel } from '../../../src/runtime/engines/types.ts';
import { account, agent, entered, mode, setup, T0 } from '../models/harness.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MODE = mode('general');
const OPUS = 'claude:claude-opus-5-5';
const SOL = 'codex:gpt-6.1-sol';
const TERRA = 'codex:gpt-6.1-terra';
const LUNA = 'codex:gpt-6-luna';
const API_OPUS = 'anthropic:claude-opus-5-5';

const caps = { vision: true, tools: true, structuredOutput: true };
const PRIORS = Priors.parse({
  version: 'stand-in', categories: {}, models: [
    { match: 'claude-opus-5-5*', name: 'Claude Opus 5.5', tier: 'frontier', relCost: 0.6, smarts: 94, caps },
    { match: 'claude-sonnet-5-5*', name: 'Claude Sonnet 5.5', tier: 'strong', relCost: 0.35, smarts: 88, caps },
    { match: 'gpt-6.1-sol*', name: 'GPT-6.1 Sol', tier: 'frontier', relCost: 0.3, smarts: 91, caps },
    { match: 'gpt-6.1-terra*', name: 'GPT-6.1 Terra', tier: 'strong', relCost: 0.1, smarts: 86, caps },
    { match: 'gpt-6-luna*', name: 'GPT-6 Luna', tier: 'small', relCost: 0.03, smarts: 72, caps: { tools: true, structuredOutput: true } },
    { match: 'grok-4.7*', name: 'Grok 4.7', tier: 'strong', relCost: 0.2, smarts: 85, caps: { tools: true, structuredOutput: true } },
  ],
});

const listed = (...models: string[]): EngineModel[] => models.map((model) => ({ model, name: model, efforts: [] }));
const week = (usedPercent: number, resetsAt?: number): AccountLimits => ({ readAt: T0, windows: [{ name: 'week', windowMinutes: 10_080, usedPercent, ...(resetsAt ? { resetsAt } : {}) }] });

/** The Mac of the report: two Codex plans, and a Claude plan the model was chosen from. Paid use is off, as delivered. */
async function mac(options: { claude?: Parameters<typeof account>[2]; more?: ReturnType<typeof account>[]; routing?: Record<string, unknown> } = {}) {
  const h = setup({ priors: PRIORS });
  h.accounts.candidates = (engine, model?: string) => selectCandidates(h.accounts.accounts, engine, h.clock.now(), model);
  h.settings.update({ routing: { allowPaidFallback: false, work: OPUS, ...options.routing } });
  h.accounts.upsert(account('codex_1', 'codex', { limits: week(10) }), false);
  h.accounts.upsert(account('codex_2', 'codex', { limits: week(20) }), false);
  h.accounts.upsert(account('claude_1', 'claude', { limits: week(10), ...options.claude }), false);
  for (const more of options.more ?? []) h.accounts.upsert(more, false);
  h.engine('codex').lists.set('codex', listed('gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna'));
  h.engine('claude').lists.set('claude', listed('claude-opus-5-5', 'claude-sonnet-5-5'));
  h.engine('anthropic').lists.set('anthropic', listed('claude-opus-5-5'));
  h.engine('compatible').lists.set('xai', listed('grok-4.7'));
  await h.catalog.refresh({ force: true });
  const route = (who = agent('ag_x'), more: Partial<RouteRequest> = {}) => h.router.route({ agent: who, mode: MODE, ...more });
  return { h, route };
}

const lead = agent('ag_lead', { template: 'manager' });
const pinned = agent('ag_pin', { modelPolicy: { pin: OPUS } });

test('two Codex plans, Opus still chosen, the Claude plan signed out: the turn runs at once on a connected model', async () => {
  const { h, route } = await mac();
  h.accounts.markUnavailable('claude_1', 'needs_login');
  h.catalog.rebuild();
  for (const who of [agent('ag_x'), pinned]) { // the company's model, an agent's own
    const got = await route(who);
    assert.equal(got.engine, 'codex');
    assert.equal(got.standIn, true);
    assert.match(got.reason, /^Claude Opus 5\.5 cannot run now \(claude_1 signed out\) – GPT-6\.1 \w+ stands in$/);
  }
  assert.equal(pinned.modelPolicy?.pin, OPUS, 'the choice stays');
});

test('the Claude plan was removed, so its models left the list: the turn runs at once and names the missing model', async () => {
  const { h, route } = await mac();
  h.accounts.remove('claude_1');
  await h.catalog.refresh({ force: true });
  assert.equal(h.catalog.get(OPUS), undefined);
  for (const who of [agent('ag_x'), pinned]) {
    const got = await route(who);
    assert.equal(got.engine, 'codex');
    assert.equal(got.standIn, true);
    assert.match(got.reason, /^claude-opus-5-5 is not connected – GPT-6\.1 \w+ stands in$/);
  }
});

test('every plan of the chosen model used up for days: another model answers now, keeps the turns after it, and the chosen one is back after the reset', async () => {
  const reset = T0 + 3 * DAY;
  const { h, route } = await mac({ claude: { limits: week(100, reset) } });
  const first = await route();
  assert.equal(first.modelId, TERRA, 'a clever one that is good value');
  assert.match(first.reason, /^Claude Opus 5\.5 cannot run now \(claude_1 .+\) – GPT-6\.1 Terra stands in$/);
  h.clock.advance(HOUR);
  const next = await route(undefined, { on: first.modelId });
  assert.deepEqual([next.modelId, next.standIn], [TERRA, true]);
  h.clock.set(reset + MIN);
  h.accounts.updateLimits('claude_1', { ...week(0, reset + 7 * DAY), readAt: h.clock.now() });
  const back = await route(undefined, { on: first.modelId });
  assert.deepEqual([back.modelId, back.accountId, back.standIn, back.by], [OPUS, 'claude_1', undefined, 'pin']);
});

test('whoever leads gets the strongest that runs, the others good value; a session that stands in already keeps its model', async () => {
  const { route } = await mac({ claude: { state: 'needs_login' } });
  assert.equal((await route(lead)).modelId, SOL);
  assert.equal((await route()).modelId, TERRA);
  assert.equal((await route(undefined, { on: SOL })).modelId, SOL, 'no hop to a cheaper one mid-session');
  assert.equal((await route(undefined, { on: LUNA })).modelId, TERRA, 'but a weak one is no place to stay');
});

test('what the company excludes never stands in, is never best, named, pinned or a helper – set by maker, connection or model', async () => {
  const { h, route } = await mac({ claude: { state: 'needs_login' }, more: [entered('gpt_key', 'openai')] });
  h.engine('openai').lists.set('openai', listed('gpt-6.1-sol'));
  await h.catalog.refresh({ force: true });
  const everyWay: Array<[ReturnType<typeof agent>, Partial<RouteRequest>]> = [
    [agent('ag_x'), {}], [lead, {}], [pinned, {}], [agent('ag_x'), { best: true }], [agent('ag_x'), { model: SOL }], [agent('ag_x'), { on: SOL }],
    [agent('ag_x'), { needs: { vision: true } }], [agent('ag_gpt', { modelPolicy: { pin: SOL } }), {}], [agent(SYSTEM_ID), {}],
  ];
  assert.equal((await route()).engine, 'codex', 'without the exclusion it stands in');
  createPolicyApi(() => h.services).set({}, { avoid: ['codex', 'openai', 'gpt'] });
  for (const [who, more] of everyWay) await assert.rejects(route(who, more), (error: Error) => !/stands in/.test(error.message), `${who.id} ${JSON.stringify(more)}`);
  h.accounts.upsert(entered('grok_key', 'xai'));
  await h.catalog.refresh({ force: true });
  for (const [who, more] of everyWay.filter(([, more]) => !more.needs)) assert.equal((await route(who, more)).accountId, 'grok_key', `${who.id} ${JSON.stringify(more)}`);
  assert.match((await route(agent('ag_x'), { model: SOL })).reason, /^GPT-6\.1 Sol is excluded for this company – Grok 4\.7 stands in, billed per use$/);
  createPolicyApi(() => h.services).set({}, {});
  assert.equal((await route()).engine, 'codex');
});

test('a key a person entered runs the chosen model with no second consent – after the plans, and not when it is switched off or kept for another use', async () => {
  const key = entered('own_key', 'anthropic');
  const { h, route } = await mac({ claude: { limits: week(100, T0 + 3 * DAY) }, more: [key] });
  assert.equal((await route()).engine, 'codex', 'a plan that can stand in goes first');
  for (const id of ['codex_1', 'codex_2']) h.accounts.updateLimits(id, week(100, T0 + DAY));
  const own = await route();
  assert.deepEqual([own.modelId, own.accountId, own.standIn], [API_OPUS, 'own_key', undefined]);
  h.accounts.upsert({ ...key, enabled: false });
  await assert.rejects(route(), /Waiting for Claude Opus 5\.5/);
  h.accounts.upsert({ ...key, personKey: undefined }); // an agent connected it, or it is from before anybody kept who did
  await assert.rejects(route(), /Waiting for Claude Opus 5\.5/, 'nobody agreed to its bill');
  h.accounts.upsert({ ...key, secretId: 'sec_other' });
  await assert.rejects(route(), /Waiting for Claude Opus 5\.5/, 'nor to the one that took its place');
});

test('a strong model on an entered key goes before a weak one on a plan, unless that key is kept for another use', async () => {
  const { h, route } = await mac({ claude: { state: 'needs_login' }, more: [entered('grok_key', 'xai')] });
  h.engine('codex').lists.set('codex', listed('gpt-6-luna'));
  await h.catalog.refresh({ force: true });
  const got = await route();
  assert.equal(got.accountId, 'grok_key');
  assert.match(got.reason, /Grok 4\.7 stands in, billed per use$/);
  h.settings.update({ providers: { grok_key: { models: [{ id: 'grok-4.7', uses: ['decision'] }] } } } as never);
  assert.equal((await route()).modelId, LUNA);
});

test('what a plan bills beyond its quota stays locked while paid use is off', async () => {
  const { h, route } = await mac({ claude: { limits: week(100, T0 + 3 * DAY), extraUsage: true } });
  assert.equal((await route()).engine, 'codex');
  for (const id of ['codex_1', 'codex_2']) h.accounts.upsert({ ...h.accounts.get(id)!, limits: week(100, T0 + DAY), extraUsage: true });
  await assert.rejects(route(), (error: { retryAfterMs?: number }) => error.retryAfterMs === DAY);
});

test('a pause of minutes is waited out, a longer one is not – and a model that already stands in goes on meanwhile', async () => {
  const { h, route } = await mac();
  h.accounts.markLimited('claude_1', T0 + 3 * MIN);
  await assert.rejects(route(), (error: { retryAfterMs?: number }) => error.retryAfterMs === 3 * MIN);
  assert.equal((await route(undefined, { on: TERRA })).modelId, TERRA);
  h.accounts.markLimited('claude_1', T0 + 15 * MIN);
  assert.equal((await route()).modelId, TERRA);
});

test('failed only just now in this turn: the turn waits a moment for its model instead of changing it', async () => {
  const { route } = await mac();
  await assert.rejects(route(undefined, { exclude: ['claude_1'] }), (error: { retryAfterMs?: number }) => (error.retryAfterMs ?? 0) > 0 && error.retryAfterMs! <= MIN);
});

test('a plan whose quota is being read is waited for a moment, not switched away from', async () => {
  const { h, route } = await mac({ claude: { limits: undefined } });
  assert.equal((await route()).engine, 'codex', 'nobody reads it: no reason to wait');
  Object.assign(h.accounts, { reading: (id: string) => id === 'claude_1' });
  await assert.rejects(route(), (error: { retryAfterMs?: number }) => (error.retryAfterMs ?? 0) > 0 && error.retryAfterMs! <= MIN);
});

test('a picture for a chosen model that reads none goes to one that does; none there says so', async () => {
  const { h, route } = await mac({ claude: { state: 'needs_login' }, more: [entered('grok_key', 'xai')], routing: { work: 'xai:grok-4.7' } });
  assert.equal((await route()).modelId, 'xai:grok-4.7');
  assert.equal((await route(undefined, { needs: { vision: true } })).engine, 'codex');
  for (const id of ['codex_1', 'codex_2']) h.accounts.markUnavailable(id, 'needs_login');
  await assert.rejects(route(undefined, { needs: { vision: true } }), /No connected model can read images/);
});

test('nothing chosen, or only a plan: the best connected model runs, whichever plan is gone', async () => {
  const { route } = await mac({ claude: { state: 'needs_login' }, routing: { work: 'claude' } });
  assert.equal((await route()).modelId, SOL);
});

test('nothing chosen: a session keeps its model – one that only stood in goes back to the best once that runs, one on a key back to a plan', async () => {
  const { h, route } = await mac({ claude: { limits: week(100, T0 + DAY) }, routing: { work: 'auto' }, more: [entered('grok_key', 'xai')] });
  h.engine('codex').lists.set('codex', listed('gpt-6.1-terra', 'gpt-6-luna'));
  await h.catalog.refresh({ force: true });
  const runs: Array<{ status: string; model: string; route: { standIn?: true } }> = [];
  Object.assign(h.services, { runs: { list: () => runs } });
  const first = await route();
  assert.deepEqual([first.modelId, first.standIn], [TERRA, true], 'the best one is used up');
  runs.push({ status: 'done', model: first.modelId, route: { standIn: true } });
  const next = await route(undefined, { on: TERRA });
  assert.deepEqual([next.modelId, next.standIn], [TERRA, true]);
  h.clock.set(T0 + DAY + MIN);
  h.accounts.updateLimits('claude_1', { ...week(0, T0 + 8 * DAY), readAt: h.clock.now() });
  assert.equal((await route(undefined, { on: TERRA })).modelId, OPUS);
  runs[0]!.route = {};
  assert.equal((await route(undefined, { on: TERRA })).modelId, TERRA, 'a session that chose it itself stays');
  assert.equal((await route(undefined, { on: 'xai:grok-4.7' })).modelId, OPUS, 'a plan can run again: off the key');
});

test('nothing chosen: an agent that split after its stand-in goes back too – the turns of its parts are not its own', async () => {
  const { h, route } = await mac({ claude: { limits: week(100, T0 + DAY) }, routing: { work: 'auto' } });
  h.db.run("INSERT INTO agents (id, name, role, avatar, created_by, created_at, updated_at) VALUES ('ag_x', 'x', '', '{}', 'human', 0, 0)");
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  Object.assign(h.services, { runs });
  let turn = 0;
  const ran = (standIn: boolean, splitId?: string) => {
    h.clock.set(h.clock.now() + 1000);
    const { id } = runs.start({ id: `run_${++turn}`, agentId: 'ag_x', trigger: 'message', model: TERRA, ...(splitId ? { splitId } : {}), route: { reason: 'test', by: 'router', category: 'work', ...(standIn ? { standIn: true } : {}) } });
    runs.finish(id, { status: 'done' });
  };
  ran(true); // its own turn stood in …
  for (let part = 0; part < 30; part++) ran(false, `sp_${part}`); // … and split; the parts were started on that model by name
  h.clock.set(T0 + DAY + MIN);
  h.accounts.updateLimits('claude_1', { ...week(0, T0 + 8 * DAY), readAt: h.clock.now() });
  assert.equal((await route(undefined, { on: TERRA })).modelId, OPUS);
  ran(false);
  assert.equal((await route(undefined, { on: TERRA })).modelId, TERRA, 'its own later turn on it counts');
});

test('only when nothing connected can run does the turn wait, for whichever is back first', async () => {
  const { h, route } = await mac({ claude: { limits: week(100, T0 + 3 * DAY) } });
  h.accounts.updateLimits('codex_1', week(100, T0 + 5 * HOUR));
  h.accounts.updateLimits('codex_2', week(100, T0 + 2 * HOUR));
  await assert.rejects(route(), (error: Error & { retryAfterMs?: number }) => /Waiting for Claude Opus 5\.5/.test(error.message) && error.retryAfterMs === 2 * HOUR);
  assert.equal(choose(h.services, { agent: agent('ag_x'), mode: MODE }).route, undefined);
});
