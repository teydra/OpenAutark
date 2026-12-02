// The account of one engine attempt, watched while it runs: a local or synced off switch cuts it, so turn.ts can reroute
// it at once. 30.11.2026 (feedback 3EF84743): and the cost lock (accounts/paid-lock.ts) – checked right before every
// engine request, the continuations too, and cutting the attempt when paid use is switched off or the provider's reading
// shows paid extra usage (turn.ts then reroutes it within the plans, or pauses it). Always with the setting and the account
// as they are now.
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
  const account = () => { try { return services.accounts.get(turn.account.id) ?? turn.account; } catch { return turn.account; } };
  const at = () => ({ now: services.clock.now(), model: turn.model });
  const check = () => assertChargeAllowed(services.settings, account(), 'turn', at());
  return {
    check,
    limits(reading) {
      const moment = at();
      const paid = paidSince(services.settings, account(), reading, moment);
      services.accounts.updateLimits(turn.account.id, reading);
      if (paid) watch.cutPaid(accountPaidError(account(), paid, 'turn', moment));
    },
    cuts() {
      const offs = [
        services.bus.on('account.upserted', (changed) => { if (changed.id === turn.account.id && changed.enabled === false) watch.cutSwitchedOff(); }),
        services.bus.on('settings.updated', () => { try { check(); } catch (error) { if (error instanceof WorkforceError) watch.cutPaid(error); } }),
      ];
      return () => { for (const off of offs) off(); };
    },
  };
}
