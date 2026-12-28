// 2.1.118: what is left of an ACP plan, read with the CLI's own command (engines/acp/quota.ts) and shown like Codex' and
// Claude Code's. Google Antigravity: `agy usage --json` – the recorded shape, what is left out of it, a malformed answer, an
// older CLI, a signed-out one; the account check takes the reading along and stays 'ok' without one; the monitor's check of a
// signed-in plan starts no agent for it.
// The samples follow answers recorded from agy 1.5.25 and 1.5.29 (no schema is published), numbers made up.
// Grok, Kimi and Copilot: acp-quota-others.test.ts. Owns: these assertions. Never: a real CLI, sign-in or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAntigravityUsage } from '../../../src/runtime/accounts/limits.ts';
import { ACP_PROVIDERS, type AcpPlanProvider } from '../../../src/runtime/engines/acp/providers.ts';
import { atLeast, QUOTA_EVERY_MS, type QuotaReader } from '../../../src/runtime/engines/acp/quota.ts';
import { quotaResetAt, weeklyWindow } from '../../../src/shared/model/plan-quota.ts';
import { readsUsage } from '../../../src/shared/model/plan-roles.ts';
import { ACP_PLAN_PROVIDERS } from '../../../src/shared/model/providers.ts';
import { limitSlots, windowLabel } from '../../../src/ui/lib/limits.ts';
import { setup } from './acp-fixture.ts';
import { quotaLaunch, unasked } from './acp-quota-fixture.ts';
import { account, untilSeen } from './fakes.ts';

const NOW = Date.parse('2026-12-22T10:00:00Z');
const WEEK = '2026-12-27T12:00:00Z', SOON = '2026-12-22T13:30:00Z';
const usage = (groups: unknown) => ({ command: { name: 'usage', data: { groups } } });
const GEMINI = { name: 'Gemini Models', buckets: [{ id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.69, reset_time: WEEK }, { id: 'gemini-5h', window: '5h', remaining_fraction: 0.97, reset_time: SOON }] };
const OTHERS = { name: 'Claude and GPT models', buckets: [{ id: '3p-weekly', window: 'weekly', remaining_fraction: 1 }] };

test('Antigravity: Google\'s own models are the plan\'s two windows, the other group\'s stand beside them under its name', () => {
  const limits = normalizeAntigravityUsage(usage([GEMINI, OTHERS]), NOW)!;
  assert.deepEqual(limits, { readAt: NOW, windows: [
    { name: 'weekly', windowMinutes: 10080, usedPercent: 31, resetsAt: Date.parse(WEEK) },
    { name: '5h', windowMinutes: 300, usedPercent: 3, resetsAt: Date.parse(SOON) },
    { name: 'weekly-claude-and-gpt', windowMinutes: 10080, usedPercent: 0 },
  ] });
  assert.equal(weeklyWindow(limits, NOW)?.usedPercent, 31, 'the rail\'s number');
  assert.deepEqual(limitSlots(limits, NOW).map((slot) => [slot.name, slot.left]), [['5h', 97], ['weekly', 69]], 'the bars in Settings');
  assert.deepEqual([windowLabel('weekly-claude-and-gpt'), windowLabel('5h-claude-and-gpt')], ['Weekly · Claude and GPT', '5-hour limit · Claude and GPT']);
});

test('Antigravity: a group used up does not use up the plan, only its own models', () => {
  const none = { window: 'weekly', remaining_fraction: 0, reset_time: WEEK };
  assert.equal(quotaResetAt(normalizeAntigravityUsage(usage([GEMINI, { ...OTHERS, buckets: [none] }]), NOW), NOW), undefined);
  const own = normalizeAntigravityUsage(usage([{ ...GEMINI, buckets: [none] }, OTHERS]), NOW);
  assert.equal(quotaResetAt(own, NOW), undefined, 'nor do its own, while the other group runs');
  assert.equal(quotaResetAt(own, NOW, 'gemini-4-neon'), Date.parse(WEEK));
});

test('Antigravity: nothing is made up – an unknown share, window or answer is no reading', () => {
  const bucket = (patch: object) => normalizeAntigravityUsage(usage([{ name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 0.5, ...patch }] }]), NOW);
  assert.deepEqual(bucket({ reset_time: 'soon' }), { readAt: NOW, windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 50 }] }, 'no reset time: the share alone');
  for (const patch of [{ remaining_fraction: undefined }, { remaining_fraction: '0.5' }, { remaining_fraction: 1.2 }, { remaining_fraction: -1 }, { remaining_fraction: NaN }, { window: 'fortnight' }, { window: '0h' }, { window: undefined }]) {
    assert.equal(bucket(patch), undefined, JSON.stringify(patch));
  }
  for (const answer of [undefined, null, 'text', [], {}, usage(undefined), usage('x'), usage([]), usage([{ name: 'Gemini Models' }]), usage([null, 3]), { command: { name: 'model', data: { groups: [GEMINI] } } }]) {
    assert.equal(normalizeAntigravityUsage(answer, NOW), undefined, JSON.stringify(answer));
  }
  assert.deepEqual(normalizeAntigravityUsage(usage([{ buckets: GEMINI.buckets }, OTHERS]), NOW)?.windows.map((window) => window.name), ['weekly-claude-and-gpt'], 'a group without a name among others: whose share it is, is unknown');
  assert.deepEqual(normalizeAntigravityUsage(usage([{ name: 'All models', buckets: GEMINI.buckets }]), NOW)?.windows.map((window) => window.name), ['weekly', '5h'], 'one group: the plan\'s');
});

test('atLeast: compares versions by number', () => {
  assert.deepEqual(['1.5.22', '1.5.9', '1.6.0', 'agy version 2.0.1 (linux)', '1.4.99', ''].map((text) => atLeast(text, [1, 5, 22])), [true, false, true, true, false, false]);
});

test('agy usage: asked with the version known, without a key, in the neutral folder; the version is read once, the usage every five minutes', async () => {
  const { found, calls, clock } = await quotaLaunch('antigravity', { '--version': '1.6.2\n', 'usage --json': `${JSON.stringify(usage([GEMINI]))}\n` });
  const reading = (await found.quota!(unasked))!;
  assert.deepEqual(reading.windows.map((window) => [window.name, window.usedPercent]), [['weekly', 31], ['5h', 3]]);
  assert.equal(reading.readAt, clock.now);
  clock.now += QUOTA_EVERY_MS - 1;
  assert.equal(await found.quota!(unasked), undefined, 'too soon: the last reading stays');
  assert.deepEqual(calls.map((call) => call.args.join(' ')), ['--version', 'usage --json'], 'and no process starts');
  assert.ok(await found.quota!(unasked, true), 'a check the person asked for reads at once');
  clock.now += QUOTA_EVERY_MS;
  assert.ok(await found.quota!(unasked));
  assert.deepEqual(calls.map((call) => call.args.join(' ')), ['--version', 'usage --json', 'usage --json', 'usage --json']);
  assert.equal(calls[1].options.cwd, '/tmp/neutral');
  assert.equal(calls[1].options.env?.GEMINI_API_KEY, '', 'the plan\'s own sign-in only');
  assert.equal(ACP_PROVIDERS.antigravity.env?.AGY_ADC_AUTH, '');
});

test('the five minutes hold across the starts of an agent', async () => {
  const { launches, calls } = await quotaLaunch('antigravity', { '--version': '1.6.2\n', 'usage --json': JSON.stringify(usage([GEMINI])) });
  const again = async () => (await launches.resolve({ provider: 'antigravity' }))!.quota!(unasked);
  assert.ok(await again());
  assert.equal(await again(), undefined);
  assert.equal(calls.filter((call) => call.args[0] === 'usage').length, 1);
});

test('agy usage: an older CLI is not asked; a failing, signed-out or talkative one gives no reading', async () => {
  const old = await quotaLaunch('antigravity', { '--version': '1.5.21\n' });
  assert.equal(await old.found.quota!(unasked), undefined);
  assert.deepEqual(old.calls.map((call) => call.args.join(' ')), ['--version'], 'it would not know the command');
  for (const answer of [1, 'Please sign in to view usage.\n', '{"command":{"name":"usage"', '']) {
    const { found } = await quotaLaunch('antigravity', { '--version': '1.6.2\n', 'usage --json': answer });
    assert.equal(await found.quota!(unasked), undefined, String(answer));
  }
});

test('the plans the app reads again are exactly those whose CLI can be asked', async () => {
  for (const provider of ACP_PLAN_PROVIDERS) assert.equal(Boolean((await quotaLaunch(provider as AcpPlanProvider, {})).found.quota), readsUsage(provider), provider);
  assert.deepEqual([readsUsage('gemini-cli'), readsUsage('codex'), readsUsage('claude'), readsUsage('openai')], [false, true, true, false]);
});

test('the account check takes the reading along; without one, or with a failing one, the plan stays connected', async () => {
  const limits = normalizeAntigravityUsage(usage([GEMINI]), NOW)!;
  const agent = (quota?: QuotaReader) => ({ launch: async () => ({ name: 'Fake Agent', command: '/bin/fake-agent', args: ['acp'], ...(quota ? { quota } : {}) }) });
  const check = (options: Parameters<typeof setup>[0], extra: Record<string, unknown>) => setup(options, extra).engine.checkAccount(account({ provider: 'antigravity' }));
  assert.deepEqual(await check({}, agent(async () => limits)), { state: 'ok', limits });
  assert.deepEqual(await check({}, agent(async () => { throw new Error('gone'); })), { state: 'ok' });
  assert.deepEqual(await check({}, agent()), { state: 'ok' });

  const how: unknown[] = [];
  const seen = agent(async (_agent, fresh) => { how.push(fresh); return limits; });
  for (const options of [undefined, { background: true }, { background: false }]) await setup({}, seen).engine.checkAccount(account({ provider: 'antigravity' }), options);
  assert.deepEqual(how, [false, undefined, true], 'only a check the person asked for is fresh');

  let asked = 0;
  const signedOut = await check({ handle: (msg, reply) => { if (msg.method !== 'session/new') return false; reply.error(-32000, 'Authentication required'); return true; } }, agent(async () => { asked += 1; return limits; }));
  assert.equal(signedOut.state, 'needs_login');
  assert.equal(asked, 0, 'a signed-out CLI is not asked: it could open its sign-in');
});

test('the monitor\'s check of a signed-in plan asks for its reading alone: no session, no agent that stays', async () => {
  const limits = normalizeAntigravityUsage(usage([GEMINI]), NOW)!;
  const rig = (quota: QuotaReader, handle?: Parameters<typeof setup>[0]) => setup(handle, { launch: async () => ({ name: 'Fake Agent', command: '/bin/fake-agent', args: ['acp'], quota }) });
  const plan = (state: 'ok' | 'cooling' | 'unknown') => account({ provider: 'grok-cli', state });

  const alone = rig(async () => limits); // the CLI has a command of its own for it
  for (const state of ['ok', 'cooling'] as const) assert.deepEqual(await alone.engine.checkAccount(plan(state), { background: true }), { state: 'ok', limits });
  assert.equal(alone.agent.calls.length, 0, 'the agent did not start');
  assert.deepEqual(await alone.engine.checkAccount(plan('unknown'), { background: true }), { state: 'ok', limits });
  assert.equal(alone.requests('session/new').length, 1, 'a login never checked is checked first');

  const through: QuotaReader = async (agent) => { await agent(); return limits; }; // Grok: the agent itself answers
  const asked = rig(through);
  assert.deepEqual(await asked.engine.checkAccount(plan('ok'), { background: true }), { state: 'ok', limits });
  assert.deepEqual([asked.agent.calls.length, asked.requests('session/new').length], [1, 0]);
  await untilSeen(() => asked.agent.calls[0].child.exitCode !== null, 'the end of the agent started for the reading');

  const used = rig(through);
  await used.engine.listModels(plan('ok'));
  await used.engine.checkAccount(plan('ok'), { background: true });
  assert.deepEqual([used.agent.calls.length, used.agent.calls[0].child.exitCode], [1, null], 'one that already ran answers and stays');
});

test('the monitor\'s check without a reading looks why: still signed in, or signed out', async () => {
  const none = { name: 'Fake Agent', command: '/bin/fake-agent', args: ['acp'], quota: async () => undefined };
  const plan = account({ provider: 'copilot', state: 'ok' });
  assert.deepEqual(await setup({}, { launch: async () => none }).engine.checkAccount(plan, { background: true }), { state: 'ok' });
  const out = setup({ handle: (msg, reply) => { if (msg.method !== 'session/new') return false; reply.error(-32000, 'Authentication required'); return true; } }, { launch: async () => none });
  assert.equal((await out.engine.checkAccount(plan, { background: true })).state, 'needs_login');
  await untilSeen(() => out.agent.calls[0].child.exitCode !== null, 'the end of the agent started for the check');
  assert.equal((await setup({}, { launch: async () => undefined }).engine.checkAccount(plan, { background: true })).state, 'error', 'the CLI is gone');
});
