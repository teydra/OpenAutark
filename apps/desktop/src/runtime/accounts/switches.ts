// The person's switches on one account (AccountService.update; split out of service.ts at its line limit, calls P4b
// 07.12.2026): plan credits (B-083), extra usage past a plan's limit (17.11.2026), a plan login kept on this PC
// (17.11.2026), and "Live voice with my ChatGPT plan" (Account.planVoice, calls rebuilt P4b – a Codex plan login only;
// runtime/calls/voice/codex-live.ts; unofficial, on by default since 09.12.2026 – migration 134 – an off stays off; the column stays on its PC, devices/sync/tables.ts),
// and (09.12.2026, task 3.4.47) "No payment method" on a key with plan credits (Account.prepaidOnly – only with `credits`;
// switching the credits off drops it).
// Owns: which account may carry which switch. Never: the person-only checks (rpc/handlers/providers.ts) or saving.

import { WorkforceError } from '../../shared/errors.ts';
import { creditsPossible, extraUsageOf } from '../../shared/model/charge.ts';
import type { Account } from '../../shared/model/providers.ts';

export interface AccountSwitches { credits?: boolean; prepaidOnly?: boolean; extraUsage?: boolean; thisPcOnly?: boolean; planVoice?: boolean }

/** Applies the switches in `patch` to `next` (a copy of `account`); throws for one the account cannot carry. */
export function applySwitches(account: Account, next: Account, patch: AccountSwitches): void {
  if (patch.credits === true) {
    // a mark elsewhere would book real pay-per-use spend as "plan, no charge"
    if (!creditsPossible(account)) throw new WorkforceError('bad_request', 'Plan credits come with an Anthropic, OpenAI or OpenAI-compatible key (a subscription such as Qwen Token Plan).');
    next.credits = true;
  } else if (patch.credits === false) delete next.credits;
  // 3.4.47: the credits' organisation has no payment method – a claim about the credits, so only with them
  if (patch.prepaidOnly === true) {
    if (!next.credits) throw new WorkforceError('bad_request', 'No payment method applies to a key with plan credits – switch on Plan credits first.');
    next.prepaidOnly = true;
  } else if (patch.prepaidOnly === false) delete next.prepaidOnly;
  if (!next.credits) delete next.prepaidOnly;
  // a plan may go on past its limit on the provider's extra usage (billed by the provider) – the person's switch, off by default
  if (patch.extraUsage === true) {
    const can = extraUsageOf(account);
    if (!can.ok) throw new WorkforceError('bad_request', can.why);
    next.extraUsage = true;
  } else if (patch.extraUsage === false) delete next.extraUsage;
  // a plan login stays on this PC, or goes to all PCs of the company (the other PCs drop it when it comes back here only)
  if (typeof patch.thisPcOnly === 'boolean') {
    if (account.auth !== 'cli') throw new WorkforceError('bad_request', 'Only a plan login can stay on this PC.');
    if (patch.thisPcOnly) next.thisPcOnly = true; else delete next.thisPcOnly;
  }
  // calls speak with ChatGPT Live on this plan: a Codex plan login only – its auth.json is the ChatGPT login
  if (patch.planVoice === true) {
    if (account.provider !== 'codex' || account.auth !== 'cli') throw new WorkforceError('bad_request', 'Only a ChatGPT plan login can speak in calls.');
    next.planVoice = true;
  } else if (patch.planVoice === false) delete next.planVoice;
}
