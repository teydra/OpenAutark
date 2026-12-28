// Usage-limit normalizers (ported 1:1 in behaviour from legacy usage.cjs) into AccountLimits.
// Owns: validation of provider limit payloads (Codex rateLimits*, Claude get_usage / rate_limit_event, Antigravity's usage,
// Grok's billing, Kimi's usage, Copilot's quota), naming of windows ("5h", "weekly", "monthly", "weekly-opus" …) and which
// model a suffixed window binds;
// B-044: Codex banked resets (`rateLimitResetCredits` of account/rateLimits/read, codex-cli 0.162 schema);
// a count-only reading keeps the stored credit details while they still match its count (mergeLimits).
// Invalid windows are dropped, never 0 %.
// Never: fetches anything or invents values (an ambiguous 100 % reading that was not rejected stays below 100).

import type { AccountLimits, LimitResets, LimitWindow, ResetCredit } from '../../shared/model/providers.ts';
import { isRecord } from '../engines/shared.ts';
import { hasPools, windowPool, windowScope } from '../../shared/model/plan-quota.ts';

const ID = /^[a-zA-Z0-9_-]{1,80}$/;

/** A calendar month as a window's length (2.1.118): the providers name the month, not its days. */
const MONTH = 43_200;

function windowName(minutes: number, suffix?: string): string {
  const base = minutes === MONTH ? 'monthly' : minutes === 10080 ? 'weekly' : minutes === 300 ? '5h' : minutes % 1440 === 0 ? `${minutes / 1440}d` : minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
  return suffix ? `${base}-${suffix}` : base;
}

function cleanLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const label = value.replace(/[\u0000-\u001f]/g, '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  return label || undefined;
}

const CONTROL = /[\u0000-\u001f\u007f]/g;
const MAX_CREDITS = 50;

/**
 * Codex `rateLimitResetCredits` (RateLimitResetCreditsSummary): the available count and, when the
 * provider sent details, the available credits (status 'available'), soonest expiry first. A bad
 * count is no reading; credits without a usable id are dropped.
 */
export function normalizeCodexResets(value: unknown): LimitResets | undefined {
  if (!isRecord(value)) return undefined;
  const count = value.availableCount;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return undefined;
  const resets: LimitResets = { available: Math.min(count, 10_000) };
  if (!Array.isArray(value.credits)) return resets; // null: only the count is known
  const credits: ResetCredit[] = [];
  for (const raw of value.credits.slice(0, MAX_CREDITS)) {
    if (!isRecord(raw) || raw.status !== 'available' || typeof raw.id !== 'string') continue;
    const id = raw.id.replace(CONTROL, '').trim();
    if (!id || id.length > 200) continue;
    const credit: ResetCredit = { id };
    const title = typeof raw.title === 'string' ? raw.title.replace(CONTROL, ' ').trim().slice(0, 120) : '';
    if (title) credit.title = title;
    if (typeof raw.expiresAt === 'number' && Number.isSafeInteger(raw.expiresAt) && raw.expiresAt > 0) credit.expiresAt = raw.expiresAt * 1000;
    credits.push(credit);
  }
  resets.credits = credits.sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity));
  return resets;
}

/**
 * Codex `account/rateLimits/read` result or `account/rateLimits/updated` params. A payload that
 * carries `rateLimitResetCredits` (the read) sets `resets` – also to undefined when it is null, so
 * mergeLimits drops an old count; one without it (the sparse push) leaves the stored resets alone.
 */
export function normalizeCodexLimits(value: unknown, now: number): AccountLimits | undefined {
  if (!isRecord(value)) return undefined;
  const byId = isRecord(value.rateLimitsByLimitId) ? value.rateLimitsByLimitId : undefined;
  const single = isRecord(value.rateLimits) ? value.rateLimits : undefined;
  const singleId = typeof single?.limitId === 'string' && ID.test(single.limitId) ? single.limitId : undefined;
  const buckets: Record<string, unknown> = byId ?? (single ? { [singleId ?? 'codex']: single } : {});
  const windows: LimitWindow[] = [];
  const wide: LimitWindow[] = [];
  for (const [id, bucket] of Object.entries(buckets).slice(0, 20)) {
    if (!ID.test(id) || !isRecord(bucket)) continue;
    const main = id === 'codex';
    if (main && bucket.limitId != null && bucket.limitId !== 'codex') continue;
    const suffix = main ? undefined : cleanLabel(bucket.limitName) ?? cleanLabel(id);
    // A non-primary bucket without a usable suffix must never occupy a primary window's name.
    if (!main && !suffix) continue;
    // A legacy singular payload may be displayed as the primary usage, but only an identified bucket proves scope.
    const provesScope = main && (byId !== undefined || singleId === 'codex');
    for (const raw of [bucket.primary, bucket.secondary]) {
      if (!isRecord(raw)) continue;
      const used = raw.usedPercent, mins = raw.windowDurationMins, reset = raw.resetsAt;
      if (typeof used !== 'number' || !Number.isFinite(used) || used < 0 || used > 100) continue;
      if (typeof mins !== 'number' || !Number.isSafeInteger(mins) || mins <= 0) continue;
      if (reset != null && !(typeof reset === 'number' && Number.isSafeInteger(reset) && reset > 0)) continue;
      const window = { name: windowName(mins, suffix), windowMinutes: mins, usedPercent: used, resetsAt: typeof reset === 'number' ? reset * 1000 : undefined };
      windows.push(window);
      if (provesScope) wide.push(window);
    }
  }
  if (!windows.length) return undefined;
  // Do not tag an ambiguous name if the provider reports two different entries for the same duration.
  const unambiguous = wide.filter((window) => wide.filter((other) => other.name === window.name).length === 1);
  const reading = { windows, readAt: now, ...scopeEvidence(unambiguous, now) };
  return Object.hasOwn(value, 'rateLimitResetCredits') ? { ...reading, resets: normalizeCodexResets(value.rateLimitResetCredits) } : reading;
}

const CLAUDE_WINDOWS: Array<[string, number, string | undefined]> = [
  ['five_hour', 300, undefined], ['seven_day', 10080, undefined], ['seven_day_opus', 10080, 'opus'],
  ['seven_day_sonnet', 10080, 'sonnet'], ['seven_day_oauth_apps', 10080, 'oauth-apps'],
];

/** Claude `get_usage` control response payload. Returns plan too. */
export function normalizeClaudeUsage(value: unknown, now: number): { limits?: AccountLimits; plan?: string } {
  if (!isRecord(value) || value.rate_limits_available !== true) return {};
  const limits = isRecord(value.rate_limits) ? value.rate_limits : {};
  const windows: LimitWindow[] = [];
  for (const [key, minutes, suffix] of CLAUDE_WINDOWS) {
    const limit = limits[key];
    if (!isRecord(limit)) continue;
    const used = limit.utilization;
    if (typeof used !== 'number' || !Number.isFinite(used) || used < 0 || used > 100) continue;
    const reset = typeof limit.resets_at === 'string' ? Date.parse(limit.resets_at) : NaN;
    windows.push({ name: windowName(minutes, suffix), windowMinutes: minutes, usedPercent: used, resetsAt: Number.isFinite(reset) && reset > 0 ? reset : undefined });
  }
  const plan = typeof value.subscription_type === 'string' && ['pro', 'max', 'ultra', 'team', 'enterprise'].includes(value.subscription_type) ? value.subscription_type : undefined;
  return { limits: windows.length ? { windows, readAt: now, ...scopeEvidence(windows, now) } : undefined, plan };
}

/** `window` of an Antigravity quota bucket in minutes; undefined for one we do not know. */
function antigravityMinutes(window: unknown): number | undefined {
  if (window === 'weekly') return 10080;
  if (window === 'daily') return 1440;
  const [, count, unit] = (typeof window === 'string' && /^(\d{1,3})([hd])$/.exec(window)) || [];
  return Number(count) > 0 ? Number(count) * (unit === 'h' ? 60 : 1440) : undefined;
}

/**
 * Antigravity's `agy usage --json` (2.1.118; no published schema – the shape recorded from 1.5.25 and 1.5.29):
 * `{command:{name:'usage', data:{groups:[{name:'Gemini Models', buckets:[{window:'weekly'|'5h', remaining_fraction?: 0..1,
 * reset_time?: ISO}]}, {name:'Claude and GPT models', …}]}}}`. Google counts its own models and the others apart: the Gemini
 * group (else the only one) is the plan's "5h" and "weekly", another group's windows carry its name ("weekly-claude-and-gpt").
 * A bucket without a share (the CLI leaves it out when it does not know it) is no window, a plan without buckets no reading.
 */
export function normalizeAntigravityUsage(value: unknown, now: number): AccountLimits | undefined {
  const command = isRecord(value) && isRecord(value.command) ? value.command : {};
  const data = command.name === 'usage' && isRecord(command.data) ? command.data : {};
  const groups = (Array.isArray(data.groups) ? data.groups : []).slice(0, 10).filter(isRecord);
  const windows = new Map<string, LimitWindow>();
  for (const group of groups) {
    const label = cleanLabel(group.name)?.replace(/-models?$/, '');
    const suffix = groups.length === 1 || label === 'gemini' ? undefined : label;
    if (groups.length > 1 && !label) continue; // whose share it is, is not said
    for (const bucket of (Array.isArray(group.buckets) ? group.buckets : []).slice(0, 10).filter(isRecord)) {
      const left = bucket.remaining_fraction, minutes = antigravityMinutes(bucket.window);
      if (minutes === undefined || typeof left !== 'number' || !(left >= 0 && left <= 1)) continue;
      const reset = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : NaN;
      const name = windowName(minutes, suffix);
      if (!windows.has(name)) windows.set(name, { name, windowMinutes: minutes, usedPercent: Math.round((1 - left) * 10_000) / 100, ...(reset > 0 ? { resetsAt: reset } : {}) });
    }
  }
  const all = groups.length === 1 && cleanLabel(groups[0].name) === 'all-models';
  return windows.size ? { windows: [...windows.values()], readAt: now, ...(all ? { replacesPools: true as const } : {}) } : undefined;
}

/** One account-wide window of a plan; undefined when the share used is no number from 0 to 100 (never a made-up 0 %). */
function planWindow(minutes: number, used: unknown, reset: unknown): LimitWindow | undefined {
  if (typeof used !== 'number' || !(used >= 0 && used <= 100)) return undefined;
  const at = typeof reset === 'string' ? Date.parse(reset) : NaN;
  return { name: windowName(minutes), windowMinutes: minutes, usedPercent: Math.round(used * 100) / 100, ...(at > 0 ? { resetsAt: at } : {}) };
}

function planReading(windows: Array<LimitWindow | undefined>, now: number): AccountLimits | undefined {
  const known = windows.filter((window) => window !== undefined);
  return known.length ? { windows: known, readAt: now } : undefined;
}

const GROK_PERIODS = new Map<unknown, number>([['USAGE_PERIOD_TYPE_WEEKLY', 10080], ['USAGE_PERIOD_TYPE_MONTHLY', MONTH]]);
const amount = (value: unknown): number => (isRecord(value) && typeof value.val === 'number' ? value.val : NaN);

/**
 * Grok Build's `x.ai/billing` over ACP (2.1.118; xai-org/grok-build, extensions/billing.rs): `{config: {creditUsagePercent, currentPeriod:
 * {type, start, end}} | null, …}`, before that `{config: {monthlyLimit: {val}, used: {val}, billingPeriodEnd}}`; `{result: …}` around
 * it is accepted as xAI's own window does. A plan reports one period, a week or a month. Usage past it is the plan used up.
 */
export function normalizeGrokBilling(value: unknown, now: number): AccountLimits | undefined {
  const body = isRecord(value) && isRecord(value.result) ? value.result : value;
  const config = isRecord(body) && isRecord(body.config) ? body.config : undefined;
  if (!config) return undefined;
  const percent = config.creditUsagePercent;
  if (typeof percent === 'number') {
    const period = isRecord(config.currentPeriod) ? config.currentPeriod : {};
    const minutes = GROK_PERIODS.get(period.type);
    return minutes ? planReading([planWindow(minutes, Math.min(percent, 100), period.end)], now) : undefined;
  }
  const limit = amount(config.monthlyLimit);
  return limit > 0 ? planReading([planWindow(MONTH, Math.min((amount(config.used) / limit) * 100, 100), config.billingPeriodEnd)], now) : undefined;
}

/**
 * Kimi Code's `GET /api/v1/oauth/usage` (2.1.118; MoonshotAI/kimi-code, packages/account/src/managed-usage.ts): `{code: 0, data: {kind: 'ok',
 * quota: {usages: {limit5h, limit7d, monthTotal, monthCode}}}}`, each `{usedRatio: 0..1, resetAt?}`; `kind: 'error'` when signed out.
 * `monthCode` is a part of `monthTotal` and stays out.
 */
export function normalizeKimiUsage(value: unknown, now: number): AccountLimits | undefined {
  const data = isRecord(value) && value.code === 0 && isRecord(value.data) && value.data.kind === 'ok' ? value.data : {};
  const usages = isRecord(data.quota) && isRecord(data.quota.usages) ? data.quota.usages : {};
  const window = (minutes: number, entry: unknown) => (isRecord(entry) && typeof entry.usedRatio === 'number' ? planWindow(minutes, entry.usedRatio * 100, entry.resetAt) : undefined);
  return planReading([window(300, usages.limit5h), window(10080, usages.limit7d), window(MONTH, usages.monthTotal)], now);
}

/**
 * Copilot's `account.getQuota` (2.1.118; github/copilot-sdk, generated rpc types): `{quotaSnapshots: {premium_interactions:
 * {remainingPercentage, entitlementRequests, isUnlimitedEntitlement, resetDate}}}` – a month's share. An unlimited plan (-1) has none.
 * `resetDate` is the time of the question, not of the reset (github/copilot-cli#4504), so no reset is named.
 */
export function normalizeCopilotQuota(value: unknown, now: number): AccountLimits | undefined {
  const snapshots = isRecord(value) && isRecord(value.quotaSnapshots) ? value.quotaSnapshots : {};
  const premium = isRecord(snapshots.premium_interactions) ? snapshots.premium_interactions : {};
  const left = premium.remainingPercentage;
  if (premium.isUnlimitedEntitlement === true || typeof left !== 'number' || !(Number(premium.entitlementRequests) > 0)) return undefined;
  return planReading([planWindow(MONTH, 100 - left, undefined)], now);
}

/** 30.11.2026: how long a report of extra usage holds when the event names no reset (the shortest plan window). */
const OVERAGE_HOLD_MS = 5 * 3_600_000;

/**
 * Claude stream-json `rate_limit_event` (shape not officially documented):
 * `{type:'rate_limit_event', rate_limit_info:{status:'allowed'|'allowed_warning'|'rejected', resetsAt (unix s), utilization?, rateLimitType?,
 * isUsingOverage?, overageInUse?}}`. Utilization units are disputed (0..1 or 0..100); values ≤ 1 are treated as fractions.
 * 30.11.2026 (feedback 3EF84743): isUsingOverage (Claude Code's own schema: the plan's window is rejected and extra usage
 * serves) or overageInUse puts `overageUntil` on the reading – calls cost money now, also under a window name unknown here.
 */
export function parseClaudeRateLimitEvent(value: unknown, now: number): { rejected: boolean; resetsAt?: number; limits?: AccountLimits } {
  const info = isRecord(value) && isRecord(value.rate_limit_info) ? value.rate_limit_info : undefined;
  if (!info) return { rejected: false };
  const rejected = info.status === 'rejected';
  const resetsAtSec = typeof info.resetsAt === 'number' && info.resetsAt > 0 ? info.resetsAt : undefined;
  const resetsAt = resetsAtSec ? (resetsAtSec < 1e12 ? resetsAtSec * 1000 : resetsAtSec) : undefined;
  let limits: AccountLimits | undefined;
  const type = typeof info.rateLimitType === 'string' ? info.rateLimitType : undefined;
  const raw = typeof info.utilization === 'number' && Number.isFinite(info.utilization) ? info.utilization : undefined;
  const known = CLAUDE_WINDOWS.find(([key]) => key === type); // same names as get_usage ("weekly-opus" …)
  const minutes = known?.[1]; // Never translate an unknown seven_day_* scope to the account-wide weekly window.
  if (minutes && (raw !== undefined || rejected)) {
    // A rejected window is used up. Otherwise 100 % is ambiguous (units, overage) and must not
    // shut the plan out until its reset – the provider's own rejection decides that.
    const scaled = raw === undefined ? 100 : raw <= 1 ? raw * 100 : raw;
    if (scaled >= 0 && scaled <= 100) {
      const used = rejected ? 100 : Math.min(scaled, 99);
      const windows = [{ name: windowName(minutes, known?.[2]), windowMinutes: minutes, usedPercent: used, resetsAt }];
      limits = { windows, readAt: now, partial: true, ...scopeEvidence(windows, now) };
    }
  }
  if (info.isUsingOverage === true || info.overageInUse === true) {
    limits = { ...(limits ?? { windows: [], readAt: now, partial: true }), overageUntil: resetsAt !== undefined && resetsAt > now ? resetsAt : now + OVERAGE_HOLD_MS };
  }
  return { rejected, resetsAt, limits };
}

/** Only called by readers that know the provider's account-wide window names. */
function scopeEvidence(windows: readonly LimitWindow[], now: number): Pick<AccountLimits, 'accountWideReadAt'> {
  const entries = windows.filter((window) => !windowScope(window.name)).map((window) => [window.name, now]);
  return entries.length ? { accountWideReadAt: Object.fromEntries(entries) } : {};
}

/**
 * The resets of a new reading: its own when it carries the key (a null summary clears them), else the
 * stored ones. B-044: a count-only reading (a background read without the credit details – Codex
 * excludeResetCreditDetails – or a summary whose `credits` was null) keeps the stored credit details,
 * minus those expired by its reading time, while they still account for its count; at a count of 0 none
 * are left. A count that moved otherwise (a reset used or granted in another app) leaves only the count –
 * which credit changed is unknown – until the next detail read (monitor.ts refreshAll).
 */
function mergeResets(previous: LimitResets | undefined, next: AccountLimits): LimitResets | undefined {
  if (!Object.hasOwn(next, 'resets')) return previous;
  const resets = next.resets;
  if (!resets || resets.credits || !previous?.credits) return resets;
  if (resets.available === 0) return { ...resets, credits: [] };
  const credits = previous.credits.filter((credit) => credit.expiresAt === undefined || credit.expiresAt > next.readAt);
  return resets.available === previous.available || credits.length === resets.available ? { ...resets, credits } : resets;
}

/**
 * Merges a reading into previous limits (same-named windows replaced; resets by mergeResets). 21.11.2026 (owner: "nur wenn
 * es mitgesendet wird, dann 5-Stunden-Limit"): a whole reading (not `partial`) that carries account-wide windows names all
 * of them – an account-wide window it leaves out (a plan without a 5-hour limit, or one that dropped it) is gone, never kept
 * from an older reading. Model windows ("weekly-opus") still merge: a Codex push carries only its main bucket.
 */
export function mergeLimits(previous: AccountLimits | undefined, next: AccountLimits): AccountLimits {
  const { partial, replacesPools, ...reading } = next;
  if (!previous) return reading;
  const whole = !partial && next.windows.some((w) => !windowScope(w.name));
  // "All models" supersedes the scoped pool too, but not individual model refusals.
  const kept = previous.windows.filter((w) => !whole || (windowScope(w.name) && !(replacesPools && windowPool(w.name))));
  const byName = new Map(kept.map((w) => [w.name, w]));
  const observed = new Map([...byName.keys()].flatMap((name) => {
    const readAt = previous.stale ? undefined : previous.accountWideReadAt?.[name];
    return readAt === undefined ? [] : [[name, readAt] as const];
  }));
  for (const w of next.windows) {
    byName.set(w.name, w);
    const readAt = next.accountWideReadAt?.[w.name];
    if (readAt === undefined) observed.delete(w.name);
    else observed.set(w.name, readAt);
  }
  const resets = mergeResets(previous.resets, next);
  // 30.11.2026: a report of extra usage outlives later one-window readings until its time; a whole reading replaces it.
  const overageUntil = next.overageUntil ?? (partial && (previous.overageUntil ?? 0) > next.readAt ? previous.overageUntil : undefined);
  return { windows: [...byName.values()], readAt: next.readAt, ...(observed.size ? { accountWideReadAt: Object.fromEntries(observed) } : {}), ...(next.stale ? { stale: true } : {}), ...(resets ? { resets } : {}), ...(overageUntil !== undefined ? { overageUntil } : {}) };
}

/** Stored limits further ahead of a new reading than this are from before this device's clock was set back: the reading stands. A probe's cache is a minute old at most, a synced reading a minute ahead at most. */
const CLOCK_BACK_MS = 2 * 60_000;

/**
 * An account's limits with a reading that may be older than they are (a probe's: cached for up to a minute).
 * 24.12.2026 (3.1.81): it was merged as if it were the newest, so the extra usage or the used-up window a turn had
 * just reported was gone until the next real read, and the cost lock let calls through. Now it takes back nothing reported since:
 * extra usage stays, and so does every window seen at the reading's time or later. A window without a time of its own (a model's,
 * or one another device read) may be older than the reading and stays only while it is used up. A newer reading is merged as ever.
 */
export function joinReading(stored: AccountLimits | undefined, reading: AccountLimits): AccountLimits {
  const joined = mergeLimits(stored, reading);
  if (!stored || stored.readAt < reading.readAt || stored.readAt - reading.readAt > CLOCK_BACK_MS) return joined;
  // The same unnamed week means different things across this change. Never mix a cached
  // two-pool reading into a newer single group (or the reverse).
  if (!reading.partial && hasPools(stored) !== hasPools(reading)) return stored;
  const seen = stored.accountWideReadAt ?? {};
  const since = stored.windows.filter((w) => (seen[w.name] !== undefined ? seen[w.name] >= reading.readAt : w.usedPercent >= 100 && (w.resetsAt === undefined || w.resetsAt > stored.readAt)));
  const times = Object.fromEntries(since.flatMap((w) => (seen[w.name] !== undefined ? [[w.name, seen[w.name]] as const] : [])));
  return mergeLimits(joined, { windows: since, readAt: stored.readAt, partial: true, accountWideReadAt: times, ...(stored.overageUntil !== undefined ? { overageUntil: stored.overageUntil } : {}) });
}
