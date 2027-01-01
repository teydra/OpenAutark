// A plan the provider refused (06.12.2026, feedback: a Claude plan paused after a failed payment still read "ok" and took
// turn after turn that failed): for a payment problem – Claude Code's assistant error 'billing_error', or an error text that
// says so in narrow words (a failed or declined payment, a past-due or paused/suspended/cancelled/expired subscription, a
// billing error) – or, 10.12.2026, for a missing licence (an ACP CLI's own notice). Classified 'unavailable' with
// details.billing (details.why unless it is the payment, and the provider's words, one line, no e-mail address), so the turn
// fails over like an outage and accounts/failure.ts switches the account off with a 'billing' hold.
// Applied where engines/claude/engine.ts, engines/codex/turn.ts and engines/acp/turn.ts map their errors.
// Owns: this signal and its error. Never: a used-up limit (a limit cools, engines map it first), a sign-in, an API key's
// used-up credit (engines/http/common.ts creditError: a day's cooling, it refills by itself) or a model's refusal.

import type { WorkforceErrorData } from '../../shared/errors.ts';
import { PLAN_REFUSALS, type PlanRefusal } from '../../shared/model/providers.ts';
import { excerpt } from '../../shared/text/chat-names.ts';

/** The provider's words for a payment problem of the plan – anchored phrases, never "billing" or "payment" alone. */
const BILLING_TEXT = /\b(?:payment (?:has )?(?:failed|was declined|declined|is past due|is overdue)|failed payment|payment method (?:failed|was declined|declined|expired|has expired)|card (?:was |has been )?declined|billing (?:error|issue|problem)|past[ -]due|(?:subscription|plan) (?:(?:is|has been|has|was) )?(?:paused|suspended|past due|inactive|expired|cancell?ed)|update your (?:payment|billing) (?:method|details|information))\b/i;
const EMAIL = /[^\s@<>()"',;]+@[^\s@<>()"',;]+\.[a-z]{2,}/gi;

/**
 * 01.01.2027: Codex's words for a ChatGPT plan without Codex. They come with the code of a used-up limit (usageLimitExceeded),
 * and a used-up Free plan says almost the same ("You've hit your usage limit. Upgrade to Plus to continue using Codex …, or try
 * again at …") with the same link – so only this beginning counts. Both stand so in Codex 0.180.0.
 */
const NO_CODEX_TEXT = /^\s*to use codex with your chatgpt plan\b/i;

/** Whether Codex says that the plan does not include it (never: that the plan is used up). */
export function planWithoutCodex(text: string | undefined): boolean {
  return Boolean(text) && NO_CODEX_TEXT.test(text!);
}

/** Whether a provider's error text names a payment problem of the plan. */
export function billingText(text: string | undefined): boolean {
  return Boolean(text) && BILLING_TEXT.test(text!);
}

/** The turn's error for a plan `who` refused; `said`: the provider's words (one line kept, addresses out). */
export function billingError(who: string, said?: string, why: PlanRefusal = 'payment'): WorkforceErrorData {
  const line = excerpt((said ?? '').split(/\r?\n/).map((part) => part.trim()).find(Boolean)?.replace(EMAIL, '[address]') ?? '', 200);
  const { reason, fix } = PLAN_REFUSALS[why];
  return {
    code: 'unavailable',
    message: `${who} refused this plan for ${reason}${why === 'payment' ? ' (billing)' : ''}${line ? `: "${line}"` : ''}. It is switched off. ${fix}`,
    details: { billing: true, ...(why === 'payment' ? {} : { why }), ...(line ? { said: line } : {}) },
  };
}
