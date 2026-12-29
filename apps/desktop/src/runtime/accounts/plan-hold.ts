// B-080: what holds an account back, as a fact – "at its limit until 12 Nov 07:00" (a used-up window of its plan) or
// "cooling until 10:05" (a short pause after a provider error). Since 09.11.2026 every signed-in plan of a provider takes
// turns (accounts/candidates.ts selectCandidates), so each account names its own hold; there is no primary that holds the
// others back and no plan that stands outside.
// Read by context/setup-facts.ts (app.status, the manager's team facts); holdOf also by routing/unfit.ts (when models are back).
// 06.12.2026: a plan switched off by itself because the provider refused it says why and since when (Account.hold,
// accounts/failure.ts).
// Also cleanLabel – an account label without e-mail addresses (moved here from context/setup-facts.ts, which re-exports it).
// Owns: this reading and its words. Never: routing or an account.

import { holdRefusal, type Account } from '../../shared/model/providers.ts';
import type { PlanUse } from '../../shared/model/plan-reserve.ts';
import { blockedUntil } from './candidates.ts';
import { stampText } from '../context/time.ts';
import { excerpt } from '../../shared/text/chat-names.ts';

const EMAIL = /[^\s@<>()"',;]+@[^\s@<>()"',;]+\.[a-z]{2,}/gi;

/** An account label without e-mail addresses (a label is free text; the email stays private). Also context/environment.ts. */
export function cleanLabel(label: string, email?: string): string {
  let out = label;
  if (email?.trim()) out = out.split(email.trim()).join('');
  out = out.replace(EMAIL, '').replace(/\s*[·(]\s*\)?\s*$/, '').trim();
  return excerpt(out, 40) || 'unnamed';
}

/**
 * What holds a switched-on account back from `model`: "at its limit until 12 Nov 07:00" (a used-up window) or "cooling until
 * 10:05" (only a cooling after a provider error), or for a plan the provider refused "switched off: payment problem
 * (billing) since 6 Dec 20:40"; undefined when it runs now or the person switched it off. `zone`: the person's time
 * zone (context/time.ts), else this PC's.
 */
export function holdState(account: Account, now: number, zone?: string, model?: string): string | undefined {
  if (!account.enabled && account.hold?.reason === 'billing') return billingHoldText(account, now, zone);
  const hold = account.enabled ? holdOf(account, now, model) : undefined;
  return hold && `${hold.reserve ? 'at its reserve' : hold.limited ? 'at its limit' : 'cooling'} until ${stampText(hold.until, zone, now)}`;
}

/** What holds `account` back from `model` now: until when, and whether its quota does (`limited`) or only a cooling – `reserve`:
 *  the share its owner keeps (29.12.2026, shared/model/plan-reserve.ts), longer than anything else; undefined when it runs. */
export function holdOf(account: Account, now: number, model?: string, use: PlanUse = 'agents'): { until: number; limited: boolean; reserve?: true } | undefined {
  const until = blockedUntil(account, now, model, use);
  if (until === undefined) return undefined;
  const without = blockedUntil({ ...account, reservePercent: undefined }, now, model, use);
  const limited = blockedUntil({ ...account, coolingUntil: undefined }, now, model, use) !== undefined;
  return { until, limited, ...(without === undefined || without < until ? { reserve: true as const } : {}) };
}

/** 06.12.2026: "switched off: payment problem (billing) since 6 Dec 20:40 – <the provider's words>" (also tools/builtin/account-steer.ts). */
export function billingHoldText(account: Pick<Account, 'hold'>, now: number, zone?: string): string {
  const hold = account.hold;
  if (!hold) return 'switched off';
  return `switched off: ${holdRefusal(hold).state} since ${stampText(hold.since, zone, now)}${hold.message ? ` – ${excerpt(hold.message.replace(EMAIL, '[address]'), 120)}` : ''}`;
}
