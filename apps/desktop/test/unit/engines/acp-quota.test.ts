// 2.1.118: what is left of an ACP plan, read with the CLI's own command (engines/acp/quota.ts) and shown like Codex' and
// Claude Code's. Google Antigravity: `agy usage --json` – the recorded shape, what is left out of it, a malformed answer, an
// older CLI, a signed-out one; the account check takes the reading along and stays 'ok' without one.
// The samples follow answers recorded from agy 1.5.25 and 1.5.29 (no schema is published), numbers made up.
// Owns: these assertions. Never: a real CLI, sign-in or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAntigravityUsage } from '../../../src/runtime/accounts/limits.ts';
import { AcpLaunches, ACP_PROVIDERS } from '../../../src/runtime/engines/acp/providers.ts';
import { atLeast } from '../../../src/runtime/engines/acp/quota.ts';
import { quotaResetAt, weeklyWindow } from '../../../src/shared/model/plan-quota.ts';
import { limitSlots, windowLabel } from '../../../src/ui/lib/limits.ts';
import { setup } from './acp-fixture.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor } from './fakes.ts';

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

test('Antigravity: the other group used up does not use up the plan; its own weekly limit does', () => {
  const none = { window: 'weekly', remaining_fraction: 0, reset_time: WEEK };
  assert.equal(quotaResetAt(normalizeAntigravityUsage(usage([GEMINI, { ...OTHERS, buckets: [none] }]), NOW), NOW), undefined);
  assert.equal(quotaResetAt(normalizeAntigravityUsage(usage([{ ...GEMINI, buckets: [none] }, OTHERS]), NOW), NOW), Date.parse(WEEK));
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

/** A launch of `provider` whose CLI answers `answers[<arguments>]` (its output, or the exit code with none). */
async function launch(provider: 'antigravity' | 'gemini-cli', answers: Record<string, string | number>) {
  const { spawn, calls } = fakeSpawn((call) => {
    const answer = answers[call.args.join(' ')] ?? '';
    setImmediate(() => { if (typeof answer === 'string') call.child.stdout.write(answer); setImmediate(() => call.child.exit(typeof answer === 'number' ? answer : 0)); });
  });
  const launches = new AcpLaunches({ finder: fakeFinder({ agy: '/bin/agy', gemini: '/bin/gemini' }), supervisor: testSupervisor(spawn), cwd: '/tmp/neutral', env: { GEMINI_API_KEY: 'not-passed-on' } });
  const found = (await launches.resolve({ provider }))!;
  calls.length = 0;
  return { found, calls };
}

test('agy usage: asked with the version known, without a key, in the neutral folder; the version is read once', async () => {
  const { found, calls } = await launch('antigravity', { '--version': '1.6.2\n', 'usage --json': `${JSON.stringify(usage([GEMINI]))}\n` });
  assert.deepEqual((await found.quota!())?.windows.map((window) => [window.name, window.usedPercent]), [['weekly', 31], ['5h', 3]]);
  await found.quota!();
  assert.deepEqual(calls.map((call) => call.args.join(' ')), ['--version', 'usage --json', 'usage --json']);
  assert.equal(calls[1].options.cwd, '/tmp/neutral');
  assert.equal(calls[1].options.env?.GEMINI_API_KEY, '', 'the plan\'s own sign-in only');
  assert.equal(ACP_PROVIDERS.antigravity.env?.AGY_ADC_AUTH, '');
});

test('agy usage: an older CLI is not asked; a failing, signed-out or talkative one gives no reading', async () => {
  const old = await launch('antigravity', { '--version': '1.5.21\n' });
  assert.equal(await old.found.quota!(), undefined);
  assert.deepEqual(old.calls.map((call) => call.args.join(' ')), ['--version'], 'it would not know the command');
  for (const answer of [1, 'Authentication required. Run agy login.\n', '{"command":{"name":"usage"', '']) {
    const { found } = await launch('antigravity', { '--version': '1.6.2\n', 'usage --json': answer });
    assert.equal(await found.quota!(), undefined, String(answer));
  }
});

test('a CLI without such a command has no reader', async () => {
  assert.equal((await launch('gemini-cli', {})).found.quota, undefined);
});

test('the account check takes the reading along; without one, or with a failing one, the plan stays connected', async () => {
  const limits = normalizeAntigravityUsage(usage([GEMINI]), NOW)!;
  const agent = (quota?: () => Promise<typeof limits | undefined>) => ({ launch: async () => ({ name: 'Fake Agent', command: '/bin/fake-agent', args: ['acp'], ...(quota ? { quota } : {}) }) });
  const check = (options: Parameters<typeof setup>[0], extra: Record<string, unknown>) => setup(options, extra).engine.checkAccount(account({ provider: 'antigravity' }));
  assert.deepEqual(await check({}, agent(async () => limits)), { state: 'ok', limits });
  assert.deepEqual(await check({}, agent(async () => { throw new Error('gone'); })), { state: 'ok' });
  assert.deepEqual(await check({}, agent()), { state: 'ok' });

  let asked = 0;
  const signedOut = await check({ handle: (msg, reply) => { if (msg.method !== 'session/new') return false; reply.error(-32000, 'Authentication required'); return true; } }, agent(async () => { asked += 1; return limits; }));
  assert.equal(signedOut.state, 'needs_login');
  assert.equal(asked, 0, 'a signed-out CLI is not asked: it could open its sign-in');
});
