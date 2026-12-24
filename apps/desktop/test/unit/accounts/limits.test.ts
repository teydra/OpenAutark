// Usage-limit normalizers (accounts/limits.ts): Codex rateLimits payloads, Claude get_usage and the
// stream's rate_limit_event (fraction vs percent, an ambiguous 100 % vs a rejection), window names
// and the models a suffixed window binds, merging and the weekly window. Invalid windows are
// dropped, never read as 0 %. B-044: Codex banked resets (rateLimitResetCredits) and how merging keeps them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  joinReading, mergeLimits, normalizeClaudeUsage, normalizeCodexLimits, normalizeCodexResets, parseClaudeRateLimitEvent,
} from '../../../src/runtime/accounts/limits.ts';
import type { AccountLimits } from '../../../src/shared/model/providers.ts';
import { longWindow, weeklyWindow, windowApplies, windowScope } from '../../../src/shared/model/plan-quota.ts';

const NOW = Date.UTC(2026, 9, 21, 9, 0, 0);
const SEC = Math.floor(NOW / 1000);

test('normalizeCodexLimits: the main bucket unsuffixed, other buckets by name; seconds become ms; bad windows dropped', () => {
  const single = normalizeCodexLimits({ rateLimits: { primary: { usedPercent: 12.5, windowDurationMins: 300, resetsAt: SEC + 3600 }, secondary: { usedPercent: 40, windowDurationMins: 10080 } } }, NOW);
  assert.deepEqual(single, {
    windows: [
      { name: '5h', windowMinutes: 300, usedPercent: 12.5, resetsAt: (SEC + 3600) * 1000 },
      { name: 'weekly', windowMinutes: 10080, usedPercent: 40, resetsAt: undefined },
    ],
    readAt: NOW,
  });
  const byId = normalizeCodexLimits({
    rateLimitsByLimitId: {
      codex: { primary: { usedPercent: 5, windowDurationMins: 1440 } },
      'gpt-5-3-codex-spark': { limitName: 'GPT-5.3 Codex Spark', primary: { usedPercent: 70, windowDurationMins: 10080 }, secondary: { usedPercent: 1, windowDurationMins: 90 } },
      'bad id!': { primary: { usedPercent: 1, windowDurationMins: 300 } },
      broken: { primary: { usedPercent: 101, windowDurationMins: 300 }, secondary: { usedPercent: -1, windowDurationMins: 300 } },
      odd: { primary: { usedPercent: 10, windowDurationMins: 1.5 }, secondary: { usedPercent: 10, windowDurationMins: 300, resetsAt: -5 } },
    },
  }, NOW);
  assert.deepEqual(byId?.accountWideReadAt, { '1d': NOW }, 'only the explicit main bucket proves exhaustion');
  const scoped = normalizeCodexLimits({ rateLimits: { limitId: 'spark', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: SEC + 3600 } } }, NOW);
  assert.equal(scoped?.windows[0]?.name, '5h-spark');
  assert.equal(scoped?.accountWideReadAt, undefined, 'a singular model bucket is not the main account bucket');
  assert.deepEqual(byId?.windows.map((window) => [window.name, window.usedPercent]), [['1d', 5], ['weekly-gpt-5-3-codex-spark', 70], ['90m-gpt-5-3-codex-spark', 1]]);
  const primary = { usedPercent: 4, windowDurationMins: 300, resetsAt: SEC + 3600 };
  const duplicate = { ...primary, usedPercent: 100 };
  const unsafe = normalizeCodexLimits({ rateLimitsByLimitId: { codex: { primary }, _: { primary: duplicate } } }, NOW);
  assert.deepEqual(unsafe?.windows.map(({ name, usedPercent }) => [name, usedPercent]), [['5h', 4]]);
  assert.deepEqual(unsafe?.accountWideReadAt, { '5h': NOW });
  assert.equal(normalizeCodexLimits({ rateLimitsByLimitId: { codex: { primary, secondary: duplicate } } }, NOW)?.accountWideReadAt, undefined,
    'conflicting primary durations do not prove exhaustion');
  assert.equal(normalizeCodexLimits({ rateLimits: { primary: { usedPercent: '40', windowDurationMins: 300 } } }, NOW), undefined, 'nothing valid: no reading');
  assert.equal(normalizeCodexLimits(null, NOW), undefined);
  assert.equal(normalizeCodexLimits([], NOW), undefined);
});

test('normalizeClaudeUsage: 5h, weekly and model windows with their reset; a plan only from the known list', () => {
  const usage = normalizeClaudeUsage({
    rate_limits_available: true, subscription_type: 'max',
    rate_limits: {
      five_hour: { utilization: 22, resets_at: '2026-10-21T12:00:00Z' },
      seven_day: { utilization: 61.5, resets_at: 'not a date' },
      seven_day_opus: { utilization: 90, resets_at: '2026-10-25T00:00:00Z' },
      seven_day_sonnet: { utilization: 140 },
      seven_day_oauth_apps: { utilization: '3' },
    },
  }, NOW);
  assert.deepEqual(usage, {
    limits: {
      windows: [
        { name: '5h', windowMinutes: 300, usedPercent: 22, resetsAt: Date.parse('2026-10-21T12:00:00Z') },
        { name: 'weekly', windowMinutes: 10080, usedPercent: 61.5, resetsAt: undefined },
        { name: 'weekly-opus', windowMinutes: 10080, usedPercent: 90, resetsAt: Date.parse('2026-10-25T00:00:00Z') },
      ],
      readAt: NOW,
      accountWideReadAt: { '5h': NOW, weekly: NOW },
    },
    plan: 'max',
  });
  assert.deepEqual(normalizeClaudeUsage({ rate_limits_available: false, rate_limits: { five_hour: { utilization: 1 } } }, NOW), {});
  assert.deepEqual(normalizeClaudeUsage({ rate_limits_available: true, subscription_type: 'ultra', rate_limits: {} }, NOW), { limits: undefined, plan: 'ultra' }); // 23.11.2026: Anthropic's name for Max 20×
  assert.deepEqual(normalizeClaudeUsage({ rate_limits_available: true, subscription_type: 'galaxy', rate_limits: {} }, NOW), { limits: undefined, plan: undefined });
});

test('parseClaudeRateLimitEvent: fractions and percents, an ambiguous 100 % stays below 100, only a rejection uses the window up', () => {
  const event = (info: Record<string, unknown>) => parseClaudeRateLimitEvent({ type: 'rate_limit_event', rate_limit_info: info }, NOW);
  const used = (info: Record<string, unknown>) => event(info).limits?.windows[0]?.usedPercent;
  assert.equal(used({ status: 'allowed', rateLimitType: 'five_hour', utilization: 0.42 }), 42, 'a fraction');
  assert.equal(used({ status: 'allowed', rateLimitType: 'five_hour', utilization: 42 }), 42, 'a percent');
  assert.equal(used({ status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 100 }), 99, 'not rejected: never shuts the plan out');
  assert.equal(used({ status: 'allowed', rateLimitType: 'seven_day', utilization: 1 }), 99, '1 reads as the whole fraction – still below 100');
  assert.equal(used({ status: 'rejected', rateLimitType: 'seven_day', utilization: 0.5 }), 100);
  assert.equal(used({ status: 'allowed', rateLimitType: 'seven_day', utilization: 250 }), undefined, 'out of range: no window');

  const rejected = event({ status: 'rejected', rateLimitType: 'seven_day_opus', resetsAt: SEC + 7200 });
  assert.deepEqual(rejected, {
    rejected: true, resetsAt: (SEC + 7200) * 1000,
    limits: { windows: [{ name: 'weekly-opus', windowMinutes: 10080, usedPercent: 100, resetsAt: (SEC + 7200) * 1000 }], readAt: NOW, partial: true },
  });
  assert.equal(event({ status: 'rejected', resetsAt: NOW + 5000 }).resetsAt, NOW + 5000, 'a reset already in ms stays');
  assert.equal(event({ status: 'rejected', resetsAt: NOW }).limits, undefined, 'no window type: no reading');
  assert.equal(event({ status: 'rejected', rateLimitType: 'seven_day_new_model', resetsAt: SEC + 7200 }).limits, undefined, 'an unknown seven-day type is never the account-wide weekly window');
  assert.deepEqual(parseClaudeRateLimitEvent({ type: 'rate_limit_event' }, NOW), { rejected: false });
  assert.deepEqual(parseClaudeRateLimitEvent('nope', NOW), { rejected: false });
});

test('mergeLimits, windowScope, windowApplies and weeklyWindow', () => {
  const previous = { windows: [{ name: '5h', windowMinutes: 300, usedPercent: 10 }, { name: 'weekly', windowMinutes: 10080, usedPercent: 30, resetsAt: NOW + 1000 }], readAt: NOW - 60_000 };
  const merged = mergeLimits(previous, { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 35, resetsAt: NOW + 1000 }], readAt: NOW });
  assert.deepEqual(merged.windows.map((window) => [window.name, window.usedPercent]), [['weekly', 35]], '21.11.2026: a whole reading names every account-wide window');
  const partial = mergeLimits(previous, { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 35, resetsAt: NOW + 1000 }], readAt: NOW, partial: true });
  assert.deepEqual(partial.windows.map((window) => [window.name, window.usedPercent]), [['5h', 10], ['weekly', 35]]);
  assert.equal(merged.readAt, NOW);
  assert.deepEqual(mergeLimits(undefined, previous), previous);

  assert.equal(windowScope('weekly-opus'), 'opus');
  assert.equal(windowScope('90m-gpt-5-3-codex-spark'), 'gpt-5-3-codex-spark');
  assert.equal(windowScope('weekly'), undefined);
  assert.equal(windowApplies('5h'), true);
  assert.equal(windowApplies('weekly-opus', 'claude-opus-5-5'), true);
  assert.equal(windowApplies('weekly-opus', 'claude-sonnet-5-5'), false);
  assert.equal(windowApplies('weekly-opus'), false, 'without a model only account-wide windows bind');
  assert.equal(windowApplies('weekly-gpt-5-3-codex-spark', 'gpt-5.3-codex-spark'), true);
  assert.equal(windowApplies('weekly-gpt-5-3-codex-spark', 'gpt-5.3-codex'), false);

  assert.equal(weeklyWindow(previous, NOW)?.usedPercent, 30);
  assert.equal(weeklyWindow(previous, NOW + 2000), undefined, 'a passed reset is unknown, not 0 %');
  assert.equal(weeklyWindow({ windows: [{ name: 'weekly-opus', windowMinutes: 10080, usedPercent: 5 }], readAt: NOW }, NOW), undefined);
});

test('B-044 normalizeCodexResets: the count, the available credits soonest expiry first, seconds become ms; bad input is no reading', () => {
  const resets = normalizeCodexResets({
    availableCount: 3,
    credits: [
      { id: 'rc_b', grantedAt: SEC, expiresAt: SEC + 7200, resetType: 'codexRateLimits', status: 'available', title: ' Bonus ' },
      { id: 'rc_a', grantedAt: SEC, expiresAt: SEC + 3600, resetType: 'codexRateLimits', status: 'available' },
      { id: 'rc_c', grantedAt: SEC, expiresAt: null, resetType: 'unknown', status: 'available' },
      { id: 'rc_used', grantedAt: SEC, status: 'redeemed', resetType: 'codexRateLimits' },
      { id: '', grantedAt: SEC, status: 'available', resetType: 'codexRateLimits' },
      'nonsense',
    ],
  });
  assert.deepEqual(resets, {
    available: 3,
    credits: [{ id: 'rc_a', expiresAt: (SEC + 3600) * 1000 }, { id: 'rc_b', title: 'Bonus', expiresAt: (SEC + 7200) * 1000 }, { id: 'rc_c' }],
  });
  assert.deepEqual(normalizeCodexResets({ availableCount: 2, credits: null }), { available: 2 }, 'null: only the count is known');
  assert.deepEqual(normalizeCodexResets({ availableCount: 0, credits: [] }), { available: 0, credits: [] });
  for (const bad of [null, {}, { availableCount: -1 }, { availableCount: 1.5 }, { availableCount: '2' }]) assert.equal(normalizeCodexResets(bad), undefined, JSON.stringify(bad));
});

test('B-044 normalizeCodexLimits + mergeLimits: a read sets the resets (also to none), a sparse push keeps the stored ones', () => {
  const windows = { primary: { usedPercent: 50, windowDurationMins: 300, resetsAt: SEC + 3600 } };
  const read = normalizeCodexLimits({ rateLimits: windows, rateLimitResetCredits: { availableCount: 1, credits: [{ id: 'rc_1', grantedAt: SEC, status: 'available', resetType: 'codexRateLimits' }] } }, NOW)!;
  assert.deepEqual(read.resets, { available: 1, credits: [{ id: 'rc_1' }] });
  const push = normalizeCodexLimits({ rateLimits: windows }, NOW + 1)!;
  assert.equal(Object.hasOwn(push, 'resets'), false, 'the push says nothing about resets');
  assert.deepEqual(mergeLimits(read, push).resets, { available: 1, credits: [{ id: 'rc_1' }] }, 'kept');
  const emptied = normalizeCodexLimits({ rateLimits: windows, rateLimitResetCredits: null }, NOW + 2)!;
  assert.equal(mergeLimits(read, emptied).resets, undefined, 'a read without resets drops the old count');
  assert.equal(Object.hasOwn(mergeLimits(undefined, push), 'resets'), false);
});

test('21.11.2026 mergeLimits: a whole reading without a 5-hour window drops the old one; a partial event keeps it', () => {
  const five = { name: '5h', windowMinutes: 300, usedPercent: 40, resetsAt: NOW + 1000 };
  const opus = { name: 'weekly-opus', windowMinutes: 10080, usedPercent: 5, resetsAt: NOW + 9000 };
  const previous = { windows: [five, { name: 'weekly', windowMinutes: 10080, usedPercent: 20, resetsAt: NOW + 9000 }, opus], readAt: NOW };
  const usage = normalizeClaudeUsage({ rate_limits_available: true, rate_limits: { five_hour: null, seven_day: { utilization: 30, resets_at: new Date(NOW + 9000).toISOString() } } }, NOW + 1).limits!;
  const whole = mergeLimits(previous, usage);
  assert.deepEqual(whole.windows.map((w) => w.name).sort(), ['weekly', 'weekly-opus'], 'the plan no longer sends a 5-hour window: none');
  const event = parseClaudeRateLimitEvent({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: SEC + 9, utilization: 0.4, rateLimitType: 'seven_day' } }, NOW + 2).limits!;
  assert.equal(event.partial, true);
  const merged = mergeLimits(previous, event);
  assert.deepEqual(merged.windows.map((w) => w.name).sort(), ['5h', 'weekly', 'weekly-opus'], 'one window event: the others stay');
  assert.equal(Object.hasOwn(merged, 'partial'), false, 'never stored');
  assert.equal(Object.hasOwn(mergeLimits(undefined, event), 'partial'), false);
  const codexWeeklyOnly = normalizeCodexLimits({ rateLimits: { primary: { usedPercent: 10, windowDurationMins: 10080, resetsAt: SEC + 9 }, secondary: null } }, NOW + 3)!;
  assert.deepEqual(mergeLimits(previous, codexWeeklyOnly).windows.map((w) => w.name).sort(), ['weekly', 'weekly-opus']);
});

test('3.1.81 joinReading: a reading older than the limits takes back nothing reported since; a newer one is merged as ever', () => {
  const five = (usedPercent: number) => ({ name: '5h', windowMinutes: 300, usedPercent, resetsAt: NOW + 9000 });
  const week = (usedPercent: number) => ({ name: 'weekly', windowMinutes: 10080, usedPercent, resetsAt: NOW + 90_000 });
  const opus = (usedPercent: number, resetsAt = NOW + 90_000) => ({ name: 'weekly-opus', windowMinutes: 10080, usedPercent, resetsAt });
  const read = (readAt: number, ...windows: Array<ReturnType<typeof week>>): AccountLimits => ({ windows, readAt, accountWideReadAt: Object.fromEntries(windows.map((w) => [w.name, readAt])) });
  const used = (limits: AccountLimits) => Object.fromEntries(limits.windows.map((w) => [w.name, w.usedPercent]));
  const reading = read(NOW, week(40));

  assert.deepEqual(joinReading(undefined, reading), reading);
  const stored: AccountLimits = { windows: [five(100), week(20)], readAt: NOW + 20, accountWideReadAt: { '5h': NOW + 20, weekly: NOW - 600_000 }, overageUntil: NOW + 9000 };
  const joined = joinReading(stored, reading);
  assert.deepEqual(used(joined), { weekly: 40, '5h': 100 }, 'the week as the reading has it, the five hours as reported since');
  assert.deepEqual([joined.readAt, joined.overageUntil, joined.accountWideReadAt], [NOW + 20, NOW + 9000, { weekly: NOW, '5h': NOW + 20 }]);
  assert.equal(Object.hasOwn(joined, 'partial'), false, 'never stored');
  assert.deepEqual(joinReading(joined, reading), joined, 'the same reading again changes nothing');
  assert.equal(joinReading({ ...stored, readAt: NOW }, reading).overageUntil, NOW + 9000, 'as old as the reading: not taken back');
  const newer = read(NOW + 21, week(41));
  assert.deepEqual(joinReading(stored, newer), mergeLimits(stored, newer), 'a newer reading stands');

  // a window without a time of its own (a model's, or one another device read) counts while it is used up
  const untimed = (...windows: Array<ReturnType<typeof week>>) => used(joinReading({ windows, readAt: NOW + 20 }, reading));
  assert.deepEqual(untimed(week(100)), { weekly: 100 });
  assert.deepEqual(untimed(week(30)), { weekly: 40 });
  const both = { ...reading, windows: [week(40), opus(10)] };
  assert.equal(used(joinReading({ windows: [opus(100)], readAt: NOW + 20 }, both))['weekly-opus'], 100);
  assert.equal(used(joinReading({ windows: [opus(100, NOW + 10)], readAt: NOW + 20 }, both))['weekly-opus'], 10, 'its reset has passed');

  // limits from before the clock was set back would hold every reading off
  const ahead = { ...stored, readAt: NOW + 11 * 60_000 };
  assert.deepEqual(joinReading(ahead, reading), mergeLimits(ahead, reading));
});

test('2.1.118 longWindow: the week, on a plan that counts by the month alone the month; a passed reset is unknown', () => {
  const month = { name: 'monthly', windowMinutes: 43_200, usedPercent: 40, resetsAt: NOW + 1000 }, week = { name: 'weekly', windowMinutes: 10080, usedPercent: 30, resetsAt: NOW + 1000 };
  assert.equal(longWindow({ windows: [month], readAt: NOW }, NOW), month);
  assert.equal(longWindow({ windows: [month], readAt: NOW }, NOW + 2000), undefined);
  assert.equal(longWindow({ windows: [month, week], readAt: NOW }, NOW), week);
  assert.equal(longWindow({ windows: [month, { ...week, resetsAt: NOW - 1 }], readAt: NOW }, NOW), undefined, 'the month never stands in for a week');
  assert.equal(longWindow(undefined, NOW), undefined);
  assert.equal(windowApplies('monthly', 'any-model'), true, 'it binds the whole plan');
});
