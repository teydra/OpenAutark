// A status check whose limits are older than what a turn reported meanwhile (accounts/limits.ts joinReading). 24.12.2026 (3.1.81):
// Claude Code's reading is cached for a minute; a check within it put that reading over the extra usage or the used-up window a
// turn had just reported, and the cost lock let calls through until the next real read. Here the real account service and the real
// Claude engine, over a scripted CLI. Owns: these assertions. Never: a real CLI, account or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertChargeAllowed, withinPlan } from '../../../src/runtime/accounts/paid-lock.ts';
import type { AccountLimits } from '../../../src/shared/model/providers.ts';
import { claudeAccount, claudeSetup } from '../engines/claude-fixture.ts';
import { turnInput } from '../engines/fakes.ts';
import { harness } from './harness.ts';

const NOW = 1_800_000_000_000; // the engine fixture's clock
const HOUR = 3_600_000;
const OPUS = 'claude-opus-5-5';
const at = (ms: number) => new Date(ms).toISOString();
const usage = (five: number) => ({ subscription_type: 'max', rate_limits_available: true, rate_limits: { five_hour: { utilization: five, resets_at: at(NOW + HOUR) }, seven_day: { utilization: 20, resets_at: at(NOW + 90 * HOUR) } } });

/** A Claude plan read once with quota left; `report` is what its next turn's stream says of the limits. */
async function plan(report: Record<string, unknown>) {
  const script = { usage: usage(30), turn: (_call: unknown, session: string) => [
    { type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'five_hour', resetsAt: (NOW + HOUR) / 1000, ...report } },
    { type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: session },
  ] };
  const claude = claudeSetup(script);
  const h = harness({ realEngine: (id) => (id === 'claude' ? claude.engine : undefined) });
  const move = (ms: number) => { claude.clock.now = NOW + ms; h.clock.set(NOW + ms); };
  move(0);
  const { id } = claudeAccount();
  h.repo.save(claudeAccount({ plan: 'max' }));
  const check = () => h.service.check(id);
  const account = () => h.service.get(id)!;
  const free = () => withinPlan(undefined, [account()], h.clock.now(), OPUS).length === 1;
  const turn = () => claude.engine.run(turnInput({ model: OPUS, account: account(), onEvent: (event: { type: string; limits?: AccountLimits }) => { if (event.type === 'limits') h.service.updateLimits(id, event.limits!); } }).input);
  await check();
  assert.equal(free(), true, 'quota left: the plan may be used');
  return { ...h, claude, script, move, check, account, free, turn, probes: () => claude.cli.of('probe').length };
}

for (const [what, report] of [
  ['paid extra usage', { status: 'allowed', utilization: 0.3, isUsingOverage: true }],
  ['a used-up window', { status: 'rejected' }],
] as const) {
  test(`${what} a turn just reported outlives a check that answers from the cached, older reading; a newer reading ends it`, async () => {
    const h = await plan(report);
    h.move(20_000);
    await h.turn();
    assert.equal(h.free(), false, 'the turn reported it');
    h.move(40_000);
    await h.check();
    assert.equal(h.probes(), 1, 'the check answered from the cache');
    assert.equal(h.free(), false, 'the older reading takes nothing back');
    assert.throws(() => assertChargeAllowed(undefined, h.account(), 'turn', { now: h.clock.now(), model: OPUS }), { code: 'unavailable' });
    assert.equal(h.account().limits!.readAt, NOW + 20_000, 'as new as the report');
    assert.equal(h.account().limits!.windows.find((w) => w.name === 'weekly')?.usedPercent, 20);

    h.script.usage = usage(5); // the plan has quota again
    h.move(90_000);
    await h.check();
    assert.equal(h.probes(), 2, 'read anew');
    assert.equal(h.free(), true);
    assert.equal(h.account().limits!.overageUntil, undefined);
    await h.claude.engine.dispose();
  });
}
