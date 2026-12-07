// A plan the provider refused for a payment problem (06.12.2026, feedback: a Claude plan paused after a failed payment still
// read "ok" and took turn after turn that failed): Claude Code's assistant error 'billing_error', or an error text that says
// so in narrow words – a failed or declined payment, a past-due or paused/suspended/cancelled/expired subscription, a
// billing error. Classified 'unavailable' with details.billing (and the provider's words, one line, no e-mail address), so
// the turn fails over like an outage and accounts/failure.ts switches the account off with a 'billing' hold.
// Applied where engines/claude/engine.ts and engines/codex/turn.ts map their errors.
// Owns: this signal and its error. Never: a used-up limit (a limit cools, engines map it first), a sign-in, an API key's
// used-up credit (engines/http/common.ts creditError: a day's cooling, it refills by itself) or a model's refusal.

import type { WorkforceErrorData } from '../../shared/errors.ts';
import { excerpt } from '../../shared/text/chat-names.ts';

/** The provider's words for a payment problem of the plan – anchored phrases, never "billing" or "payment" alone. */
const BILLING_TEXT = /\b(?:payment (?:has )?(?:failed|was declined|declined|is past due|is overdue)|failed payment|payment method (?:failed|was declined|declined|expired|has expired)|card (?:was |has been )?declined|billing (?:error|issue|problem)|past[ -]due|(?:subscription|plan) (?:(?:is|has been|was) )?(?:paused|suspended|past due|inactive|expired|cancell?ed)|update your (?:payment|billing) (?:method|details|information))\b/i;
const EMAIL = /[^\s@<>()"',;]+@[^\s@<>()"',;]+\.[a-z]{2,}/gi;

/** Whether a provider's error text names a payment problem of the plan. */
export function billingText(text: string | undefined): boolean {
  return Boolean(text) && BILLING_TEXT.test(text!);
}

/** The turn's error for a plan `who` refused for a payment problem; `said`: the provider's words (one line kept, addresses out). */
export function billingError(who: string, said?: string): WorkforceErrorData {
  const line = excerpt((said ?? '').split(/\r?\n/).map((part) => part.trim()).find(Boolean)?.replace(EMAIL, '[address]') ?? '', 200);
  return {
    code: 'unavailable',
    message: `${who} refused this plan for a payment problem (billing)${line ? `: "${line}"` : ''}. It is switched off until the payment is fixed.`,
    details: { billing: true, ...(line ? { said: line } : {}) },
  };
}
