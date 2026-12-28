// The same quota windows drive runtime eligibility and the UI's read-only limit display.
// Owns: reported quota reset times and model scopes. Never: reads the clock or changes an account.
import { accountCharge } from './charge.ts';
import type { Account, AccountLimits, LimitWindow } from './providers.ts';

/** The model a suffixed window binds ("weekly-opus" → "opus"); undefined for account-wide windows ("5h", "weekly", "monthly"). */
export function windowScope(name: string): string | undefined {
  return /^(?:weekly|\d+[dhm])-(.+)$/.exec(name)?.[1];
}

/** A model id as a window's scope: without the provider's path ("models/", "vendor/"), so every spelling of it is one. */
export function modelScope(model: string): string {
  return (model.toLowerCase().split('/').pop() ?? '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** A plan that counts two pools apart (Google Antigravity, accounts/limits.ts normalizeAntigravityUsage): Claude and GPT
 *  models in the "…-claude-and-gpt" windows, Gemini models in the unnamed weekly and 5h ones. Neither is a window of the whole account. */
const OTHERS = 'claude-and-gpt';
export type Pool = 'gemini' | typeof OTHERS;
/** The pools by the name a reader is shown, each with a model that counts against it. */
export const POOLS = [['Gemini', 'gemini'], ['Claude and GPT', 'claude']] as const;

export function hasPools(limits: AccountLimits | undefined): boolean {
  return limits?.windows.some((w) => windowScope(w.name) === OTHERS) === true;
}

export function modelPool(model: string): Pool {
  return /(^|-)(claude|gpt)(-|$)/.test(modelScope(model)) ? OTHERS : 'gemini';
}

/** The pool a window counts; an account daily quota (plain 1d) and individual model windows are not pools. */
export function windowPool(name: string): Pool | undefined {
  if (name === 'weekly' || name === '5h') return 'gemini';
  return windowScope(name) === OTHERS ? OTHERS : undefined;
}

/**
 * True when a window limits turns on `model`: account-wide windows always; a daily "1d-<model>" window that model
 * only ("…-flash" is not "…-flash-lite"); any other model window when the model id contains its scope as whole words
 * ("claude-opus-5-5" ↔ "opus", "gpt-5.3-codex-spark" ↔ "gpt-5-3-codex-spark"). Without a model only account-wide
 * windows bind; scopes that name no model ("oauth-apps") never exclude anything. With `limits` of a plan with two
 * pools, a pool's window binds that pool's models.
 */
export function windowApplies(name: string, model?: string, limits?: AccountLimits): boolean {
  const pool = windowPool(name);
  if (model && pool && hasPools(limits)) return modelPool(model) === pool;
  const scope = windowScope(name);
  if (!scope) return true;
  if (!model) return false;
  if (name.startsWith('1d-')) return modelScope(model) === scope;
  return `-${model.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-`.includes(`-${scope}-`);
}

/** The unnamed weekly window (never a 5h/session window); a reading whose reset has passed is unknown. */
export function weeklyWindow(limits: AccountLimits | undefined, now: number): LimitWindow | undefined {
  const weekly = limits?.windows.find((w) => w.name === 'weekly');
  if (!weekly) return undefined;
  if (weekly.resetsAt !== undefined && weekly.resetsAt < now) return undefined; // expired reading: unknown
  return weekly;
}

/** 2.1.118: the plan's long window – the week, on a plan that counts by the month alone (Copilot, some Grok plans) the month. */
export function longWindow(limits: AccountLimits | undefined, now: number): LimitWindow | undefined {
  if (!monthlyPlan(limits)) return weeklyWindow(limits, now);
  const month = limits?.windows.find((w) => w.name === 'monthly');
  return month?.resetsAt !== undefined && month.resetsAt < now ? undefined : month;
}

/** Whether a reading names a month and no week. */
export function monthlyPlan(limits: AccountLimits | undefined): boolean {
  return limits?.windows.some((w) => w.name === 'monthly') === true && !limits.windows.some((w) => w.name === 'weekly');
}

export function extraUsageAllowed(account: Account): boolean {
  return account.extraUsage === true && accountCharge(account) === 'plan';
}

/** Latest reset among exhausted windows that apply. Without a model, only account-wide limits count; a plan with two
 *  pools waits as a whole only while both are used up, until the first is back. */
export function quotaResetAt(limits: AccountLimits | undefined, now: number, model?: string): number | undefined {
  if (!model && hasPools(limits)) {
    const [gemini, others] = POOLS.map(([, one]) => quotaResetAt(limits, now, one));
    return gemini === undefined || others === undefined ? undefined : Math.min(gemini, others);
  }
  let reset: number | undefined;
  for (const reading of limits?.windows ?? []) {
    if (reading.usedPercent >= 100 && reading.resetsAt !== undefined && reading.resetsAt > now && windowApplies(reading.name, model, limits)) {
      reset = Math.max(reset ?? 0, reading.resetsAt);
    }
  }
  return reset;
}
