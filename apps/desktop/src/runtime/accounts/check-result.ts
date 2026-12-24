// What an account holds after its engine's status check (split from service.ts, 07.12.2026): the state, plan, e-mail and
// limits it read – readings it did not return stay – and, while it fails, why (Account.checkMessage; before that day the
// reason was dropped, and a program missing for an hour read only as "failing"). A background read (the monitor) that
// failed changes no state – except what is certain: a plan that cannot run agents (B-051 L5) and a program that is not on
// this PC – but an account already failing takes the new reason. Each new reason is logged once, not at every check.
// Owns: this reading, the reason's words (short, one line, no addresses, user names or keys) and its log line.
// Never: stores, checks or starts anything (accounts/service.ts does).

import type { Logger } from '../contracts.ts';
import type { AccountCheck } from '../engines/types.ts';
import type { Account } from '../../shared/model/providers.ts';
import { redactText } from '../../shared/secrets/redact-text.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { planBlocked } from './cli.ts';
import { joinReading } from './limits.ts';

/** A check's message as it is kept and shown: its first line, redacted (redact-text.ts), short, no " · " (route lines are cut there). */
export function checkReason(message: string | undefined): string | undefined {
  const line = message?.split(/\r?\n/).map((part) => part.trim()).find(Boolean);
  return line ? excerpt(redactText(line).replaceAll(' · ', ', '), 120) : undefined;
}

export class CheckReadings {
  private readonly log?: Logger;
  /** The reason each failing account's check logged last. */
  private readonly logged = new Map<string, string>();

  constructor(log?: Logger) {
    this.log = log;
  }

  /** The account after `result`; undefined when it stays as it is. */
  after(account: Account, result: AccountCheck, background: boolean, now: number): Account | undefined {
    const reason = result.state === 'error' ? checkReason(result.message) : undefined;
    this.note(account.id, reason);
    // Quota display may retain its last reading; the fallback lock cannot treat a failed or incomplete probe as fresh proof.
    const last = account.limits;
    const unverified = last?.accountWideReadAt ? { ...last, accountWideReadAt: undefined } : last;
    if (background && result.state === 'error' && !planBlocked(result) && !result.missing) {
      if (account.state === 'error' && reason && reason !== account.checkMessage) return { ...account, checkMessage: reason, limits: unverified };
      return last !== unverified ? { ...account, limits: unverified } : undefined;
    }
    const merged = result.limits ? joinReading(last, result.limits) : undefined; // a cached reading may be older than a turn's report
    const limits = merged ? (result.state === 'ok' ? merged : { ...merged, accountWideReadAt: undefined }) : unverified;
    const cooling = account.coolingUntil !== undefined && account.coolingUntil > now;
    return {
      ...account, state: !account.enabled ? 'disabled' : cooling && result.state === 'ok' ? 'cooling' : result.state,
      plan: result.plan ?? account.plan, email: result.email ?? account.email,
      limits,
      coolingUntil: cooling ? account.coolingUntil : undefined, checkedAt: now, checkMessage: reason,
    };
  }

  private note(id: string, reason: string | undefined): void {
    if (reason === undefined) { this.logged.delete(id); return; }
    if (this.logged.get(id) === reason) return;
    this.logged.set(id, reason);
    this.log?.warn('account check failed', { account: id, message: reason });
  }
}
