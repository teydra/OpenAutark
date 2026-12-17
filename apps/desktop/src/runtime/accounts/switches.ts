// The person's switches on one account (AccountService.update; split out of service.ts at its line limit, calls P4b
// 07.12.2026): plan credits (B-083), extra usage past a plan's limit (17.11.2026), a plan login kept on this PC
// (17.11.2026). Credit-only approval is separate (#504). The ChatGPT plan voice has no switch of its own since 17.12.2026 –
// the one voice choice (settings.voice.engine) decides.
// Owns: which account may carry which switch. Never: the person-only checks (rpc/handlers/providers.ts) or saving.

import { WorkforceError } from '../../shared/errors.ts';
import { creditsPossible, extraUsageOf } from '../../shared/model/charge.ts';
import type { Account } from '../../shared/model/providers.ts';

export interface AccountSwitches { credits?: boolean; extraUsage?: boolean; thisPcOnly?: boolean }

/** Applies the switches in `patch` to `next` (a copy of `account`); throws for one the account cannot carry. */
export function applySwitches(account: Account, next: Account, patch: AccountSwitches): void {
  if (patch.credits === true) {
    // a mark elsewhere would book real pay-per-use spend as "plan, no charge"
    if (!creditsPossible(account)) throw new WorkforceError('bad_request', 'Plan credits come with an Anthropic, OpenAI or OpenAI-compatible key (a subscription such as Qwen Token Plan).');
    next.credits = true;
  } else if (patch.credits === false) delete next.credits;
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
}
