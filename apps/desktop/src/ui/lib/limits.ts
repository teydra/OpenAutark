// Plan limit texts shared by the quota rail (shell/QuotaRail.tsx) and the account rows
// (settings/AccountRow.tsx, B-044): humanized window names, the share left, the reset countdown
// with its clock time ("resets in 2 h 14 min (14:27)"), the rail's 5-hour ring and short wait ("42m", B-078), the slots of a plan row
// (5-hour limit, Weekly – '–' while a reading is missing; no 5-hour slot once a reading has no 5-hour window, #28; Monthly in the
// place of Weekly on a plan that counts by the month alone, 2.1.118) and the
// limit resets: what each plan's provider offers (a banked reset used here, a link to its own page, or none), and the banked
// Codex resets (count, the credit a reset uses and when it expires, the confirm and outcome texts).
// Owns: these display rules. Never: fetches, estimates or changes a limit – every number comes from
// the runtime's readings (an unknown or passed reading is '–', never 0 % or 100 %).

import { monthlyPlan, quotaResetAt } from '../../shared/model/plan-quota.ts';
import type { AccountLimits, LimitResets, LimitWindow, ProviderId, ResetCredit } from '../../shared/model/providers.ts';
import type { ResetOutcome } from '../../shared/api/methods-providers.ts';
import { locale, relative, relativeDay, resetTime, time } from './format.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WINDOW_LABELS: Record<string, string> = {
  '5h': '5-hour limit', weekly: 'Weekly', monthly: 'Monthly', '1d': 'Daily',
  '5h-claude-and-gpt': '5-hour limit · Claude and GPT', 'weekly-claude-and-gpt': 'Weekly · Claude and GPT', // 2.1.118: Antigravity's second quota
};
const dayTimeFmt = new Intl.DateTimeFormat(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** "5-hour limit", "Weekly", "Weekly · Opus"; any other window keeps its runtime name. */
export function windowLabel(name: string): string {
  if (WINDOW_LABELS[name]) return WINDOW_LABELS[name];
  if (name.startsWith('weekly-')) return `Weekly · ${name.slice(7).replace(/^./, (c) => c.toUpperCase())}`;
  if (name.startsWith('1d-')) return `Daily · ${name.slice(3)}`; // AF-024: a model's own daily quota
  return name;
}

/** Percent left; undefined once the window's reset has passed (the reading no longer applies). */
export function leftOf(window: LimitWindow, now: number): number | undefined {
  return window.resetsAt !== undefined && window.resetsAt <= now ? undefined : Math.max(0, Math.round(100 - window.usedPercent));
}

/**
 * "in 45 min", "in 2 h 14 min", and beyond a day the calendar days ("tomorrow", "in 4 days" – format.ts
 * relativeDay, so the word always matches the weekday in brackets); below a minute format.ts relative.
 */
export function countdown(resetsAt: number, now: number): string {
  const ms = resetsAt - now;
  if (ms >= DAY) return relativeDay(resetsAt, now);
  if (ms < 60_000) return relative(resetsAt, now);
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `in ${hours} h ${rest} min` : `in ${hours} h`;
}

/** B-078 (D17): the rail's short wait until a reset – "42m", "2h 5m", "2h", "<1m", from a day on "3d 4h"/"3d" (the weekly
 *  reset of a plan without a 5-hour limit, 21.11.2026); undefined once it has passed. */
export function shortWait(resetsAt: number, now: number): string | undefined {
  const ms = resetsAt - now;
  if (ms <= 0) return undefined;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return hours % 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${hours / 24}d`;
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/**
 * B-078 (D17): a plan's 5-hour window for the rail's ring – undefined when the plan's last whole reading sent none (some
 * Claude and Codex plans have no 5-hour limit; the runtime then keeps none, accounts/limits.ts mergeLimits – the ring is the
 * weekly limit); `left` undefined once its reset has passed (the track alone).
 */
export function fiveHourOf(limits: AccountLimits | undefined, now: number): { left?: number; resetsAt?: number } | undefined {
  const window = limits?.windows.find((entry) => entry.name === '5h');
  if (!window) return undefined;
  const left = leftOf(window, now);
  return { ...(left !== undefined ? { left } : {}), ...(window.resetsAt !== undefined && left !== undefined ? { resetsAt: window.resetsAt } : {}) };
}

/** The reset's clock time: "14:27" within a day, "Tue 09:00" within a week, else "20 Oct, 14:27". */
export function resetClock(resetsAt: number, now: number): string {
  const ms = resetsAt - now;
  if (ms < DAY) return time(resetsAt);
  return ms < 7 * DAY ? dayTimeFmt.format(resetsAt) : resetTime(resetsAt);
}

export function quotaLabel(limits: AccountLimits | undefined, now: number, includedOnly = false): string | undefined {
  const reset = quotaResetAt(limits, now);
  return reset === undefined ? undefined : (includedOnly ? 'Included quota used up until ' : 'Used up until ') + resetClock(reset, now);
}

/** "64% left · resets in 2 h 14 min (14:27)"; '–' while unknown or once the reset has passed. */
export function windowText(window: LimitWindow | undefined, now: number): string {
  const left = window ? leftOf(window, now) : undefined;
  if (!window || left === undefined) return '–';
  return window.resetsAt === undefined ? `${left}% left` : `${left}% left · resets ${countdown(window.resetsAt, now)} (${resetClock(window.resetsAt, now)})`;
}

/** One fixed bar of a plan row. */
export interface LimitSlot {
  name: string;
  label: string;
  /** Percent left (bar width); undefined = unknown ('–', empty bar). */
  left?: number;
  /** "5-hour limit · 64% left · resets in 2 h 14 min (14:27)" */
  line: string;
  /** With a reading (15.12.2026, the compact row): the window's reset time and "5h 64% · resets 14:27". */
  resetsAt?: number;
  brief?: string;
}

const SHORT_SLOTS: Record<string, string> = { '5h': '5h', weekly: 'Week', monthly: 'Month' };

/** The windows a plan row reserves a bar for, in this order. */
const planSlots = (limits: AccountLimits | undefined): readonly string[] => ['5h', monthlyPlan(limits) ? 'monthly' : 'weekly'];

/** The two fixed bars of a plan row (5-hour limit, Weekly or Monthly), each '–' while its reading is missing. */
export function limitSlots(limits: AccountLimits | undefined, now: number): LimitSlot[] {
  // teydra/OpenAutark#28 (from desquerteur/Autark-Plus b560c13): Codex plans and idle Claude plans report only the weekly
  // window; an empty "5-hour limit · –" bar read as broken. Before the first reading both slots stand and wait.
  const noFiveHour = Boolean(limits?.windows.length) && !limits!.windows.some((entry) => entry.name === '5h');
  return planSlots(limits).filter((name) => !(noFiveHour && name === '5h')).map((name) => {
    const window = limits?.windows.find((entry) => entry.name === name);
    const left = window ? leftOf(window, now) : undefined;
    const line = `${windowLabel(name)} · ${windowText(window, now)}`;
    if (left === undefined) return { name, label: windowLabel(name), line };
    const resetsAt = window!.resetsAt;
    const brief = `${SHORT_SLOTS[name]} ${left}% left${resetsAt === undefined ? '' : ` · resets ${resetClock(resetsAt, now)}`}`;
    return { name, label: windowLabel(name), left, line, ...(resetsAt === undefined ? {} : { resetsAt }), brief };
  });
}

/** AF-024: the used-up daily quotas of an account without limit bars (Gemini CLI, a Gemini API key), each with its reset. */
export function dailyLines(limits: AccountLimits | undefined, now: number): string[] {
  return (limits?.windows ?? []).filter((window) => /^1d(?:-|$)/.test(window.name) && window.usedPercent >= 100 && (window.resetsAt ?? 0) > now)
    .map((window) => `${windowLabel(window.name)} · ${windowText(window, now)}`);
}

/** The readings outside the fixed slots ("Weekly · Opus · 80% left · …"), for a tooltip. */
export function otherWindows(limits: AccountLimits | undefined, now: number): string[] {
  const slots = planSlots(limits);
  return (limits?.windows ?? []).filter((window) => !slots.includes(window.name)).map((window) => `${windowLabel(window.name)} · ${windowText(window, now)}`);
}

// ------------------------------------------------------------------ limit resets: what each provider offers

/** A way to get a used-up limit back early: redeemed here, on the provider's own page, or not at all. */
export type ResetOffer =
  | { kind: 'banked' }
  | { kind: 'link'; label: string; url: string; note: string }
  | { kind: 'none' };

const NONE = { kind: 'none' } as const; // not typed as ResetOffer: planReset hands it out where 'banked' is excluded

/**
 * One line per plan provider (checked 26.12.2026). Claude's resets work only on claude.ai and in its apps, and no program
 * can read them (support.claude.com/en/articles/17007452): a link, never a count and never "none".
 */
export const PLAN_RESETS: Partial<Record<ProviderId, ResetOffer>> = {
  codex: { kind: 'banked' },
  claude: { kind: 'link', label: 'Reset on claude.ai', url: 'https://claude.ai/settings/usage', note: 'If Claude gave your plan a reset, use it there.' },
  antigravity: NONE,
  'gemini-cli': NONE,
  copilot: NONE,
  'kimi-cli': NONE,
  'grok-cli': NONE,
};

export const NO_RESET = 'No reset available';

/**
 * What one plan shows: its banked count, the provider's page or NO_RESET; undefined where nothing can be said (no plan
 * provider, or a Codex plan whose resets were never reported).
 */
export function planReset(provider: ProviderId, limits: AccountLimits | undefined): Exclude<ResetOffer, { kind: 'banked' }> | { kind: 'banked'; count: number } | undefined {
  const offer = PLAN_RESETS[provider];
  if (offer?.kind !== 'banked') return offer;
  const count = resetCount(limits?.resets);
  return count === undefined ? undefined : count > 0 ? { kind: 'banked', count } : NONE;
}

// ------------------------------------------------------------------ banked resets (Codex)

/** The available count; undefined when the provider never reported resets. */
export function resetCount(resets: LimitResets | undefined): number | undefined {
  return resets?.available;
}

/** The credit a reset uses: the available one that expires first (undefined when only the count is known). */
export function nextCredit(resets: LimitResets | undefined, now: number): ResetCredit | undefined {
  return resets?.credits?.find((credit) => credit.expiresAt === undefined || credit.expiresAt > now);
}

/** "Use reset (2)", "Use reset (–)" while unknown. */
export function resetButtonLabel(resets: LimitResets | undefined): string {
  const count = resetCount(resets);
  return `Use reset (${count === undefined ? '–' : count})`;
}

/** "1 reset available", "3 resets available · Next expires 3 Nov, 14:27" (the quota card). */
export function resetsAvailableText(count: number, next?: ResetCredit): string {
  const expiry = count > 0 ? resetExpiryText(next) : undefined;
  return `${count} reset${count === 1 ? '' : 's'} available${expiry ? ` · ${expiry}` : ''}`;
}

/** "Next expires 3 Nov, 14:27" for the credit a reset uses; undefined while its expiry is unknown or it never expires. */
export function resetExpiryText(next: ResetCredit | undefined): string | undefined {
  return next?.expiresAt ? `Next expires ${resetTime(next.expiresAt)}` : undefined;
}

/** The confirm text: what a reset does, how many are left, when this one expires, that it is final. */
export function resetConfirmText(resets: LimitResets | undefined, now: number): string {
  const count = resetCount(resets) ?? 0;
  const credit = nextCredit(resets, now);
  const expiry = credit?.expiresAt ? `; this one expires ${resetTime(credit.expiresAt)}` : '';
  return `Restores your 5-hour and weekly limits now. ${count} reset${count === 1 ? '' : 's'} left${expiry}. This cannot be undone.`;
}

/** The toast after the provider answered; 'alreadyRedeemed' (this attempt went through before) counts as done. */
export function resetOutcomeText(outcome: ResetOutcome): { title: string; body?: string; ok: boolean } {
  if (outcome === 'reset' || outcome === 'alreadyRedeemed') return { title: 'Limits reset', ok: true };
  if (outcome === 'nothingToReset') return { title: 'Nothing to reset', body: 'Your limits are not used enough for a reset yet. The reset is kept.', ok: false };
  return { title: 'No reset available', body: 'This account has no reset left.', ok: false };
}
