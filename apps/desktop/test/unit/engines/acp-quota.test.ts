// 2.1.118: what is left of an ACP plan, read with the CLI's own command (engines/acp/quota.ts) and shown like Codex' and
// Claude Code's. Google Antigravity: `agy usage --json` – the recorded shape, what is left out of it, a malformed answer, an
// older CLI, a signed-out one; the account check takes the reading along and stays 'ok' without one; the monitor's check of a
// signed-in plan starts no agent for it.
// The samples follow answers recorded from agy 1.5.25 and 1.5.29 (no schema is published), numbers made up.
// Grok, Kimi and Copilot: acp-quota-others.test.ts. Owns: these assertions. Never: a real CLI, sign-in or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAntigravityUsage } from '../../../src/runtime/accounts/limits.ts';
import { type QuotaReader } from '../../../src/runtime/engines/acp/quota.ts';
import { quotaResetAt, weeklyWindow } from '../../../src/shared/model/plan-quota.ts';
import { limitSlots, windowLabel } from '../../../src/ui/lib/limits.ts';
import { setup } from './acp-fixture.ts';
import { account } from './fakes.ts';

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
