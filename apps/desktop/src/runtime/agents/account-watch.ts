// The account of one engine attempt, watched while it runs: a local or synced off switch cuts it, so turn.ts can reroute
// it at once. 30.11.2026 (feedback 3EF84743): and the cost lock (accounts/paid-lock.ts) – checked right before every
// engine request, the continuations too, and cutting the attempt when paid use is switched off or the provider's reading
// shows paid extra usage (turn.ts then reroutes it within the plans, or pauses it). Always with the setting and the account
// as they are now. A prepaid-only credits key that changed or left while it ran is no confirmed one: that cuts too.
// Owns: those checks, cuts and their subscriptions. Never: picks an account or reroutes.

import type { RuntimeServices } from '../contracts.ts';
import type { AccountLimits } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { accountPaidError, assertChargeAllowed, paidSince } from '../accounts/paid-lock.ts';
import type { StallWatch } from './stall-watch.ts';
import type { RoutedTurn } from './turn-types.ts';

export interface AccountWatch {
  /** Throws the lock's refusal; right before each engine request. */
  check(): void;
  /** A limits reading of this attempt: noted on the account; one that shows paid use while it is off cuts the attempt. */
  limits(reading: AccountLimits): void;
  /** Subscribes to both cuts; returns the unsubscribe. */
  cuts(): () => void;
}

export function accountWatch(services: RuntimeServices, turn: Pick<RoutedTurn, 'account' | 'model'>, watch: Pick<StallWatch, 'cutPaid' | 'cutSwitchedOff'>): AccountWatch {
  const account = () => {
    const before = turn.account;
    let current: typeof before | undefined;
    try { current = services.accounts.get(before.id); } catch { /* a missing live reading cannot unlock credit use */ }
    if (!before.prepaidOnly && !current?.prepaidOnly) return current ?? before;
    // The adapter may already have the old credential in hand. A different live account cannot authorize sending it.
    if (!current?.enabled || current.secretId !== before.secretId || current.auth !== before.auth
      || current.envVar !== before.envVar || current.provider !== before.provider || current.baseUrl !== before.baseUrl) return undefined;
    return current;
  };
  const at = () => ({ now: services.clock.now(), model: turn.model });
  const check = () => assertChargeAllowed(services.settings, account(), 'turn', at());
  const cutIfLocked = () => { try { check(); } catch (error) { if (error instanceof WorkforceError) watch.cutPaid(error); } };
  return {
    check,
    limits(reading) {
      const current = account();
      const moment = at();
      const paid = current && paidSince(services.settings, current, reading, moment);
      services.accounts.updateLimits(turn.account.id, reading, turn.account);
      if (paid) watch.cutPaid(accountPaidError(account(), paid, 'turn', moment));
    },
    cuts() {
      const offs = [
        services.bus.on('account.upserted', (changed) => {
          if (changed.id === turn.account.id && changed.enabled === false) watch.cutSwitchedOff();
          else if (turn.account.prepaidOnly) cutIfLocked();
        }),
        services.bus.on('settings.updated', cutIfLocked),
        ...(turn.account.prepaidOnly ? [services.bus.on('account.removed', cutIfLocked)] : []),
      ];
      return () => { for (const off of offs) off(); };
    },
  };
}

/** The account was switched off by the person (read live; an account that cannot be read counts as on). */
export function accountSwitchedOff(services: RuntimeServices, accountId: string): boolean {
  try { return services.accounts.get(accountId)?.enabled === false; } catch { return false; }
}
