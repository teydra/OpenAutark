// The account of one engine attempt, watched while it runs: a local or synced off switch cuts it, so turn.ts can reroute
// it at once. 30.11.2026 (feedback 3EF84743): and the cost lock (accounts/paid-lock.ts) – checked right before every
// engine request, the continuations too, and cutting the attempt when paid use is switched off or the provider's reading
// shows paid extra usage (turn.ts then reroutes it within the plans, or pauses it). Always with the setting and the account
// as they are now. A prepaid-only credits key needs the router's exhaustion proof again at every send; loss of that
// proof (e.g. quota returns) cuts an attempt so turn.ts can reroute.
// Owns: those checks, cuts and their subscriptions. Never: picks an account or reroutes.

import type { RouteRequest, RuntimeServices } from '../contracts.ts';
import type { AccountLimits } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { accountPaidError, assertChargeAllowed, paidAllowed, paidSince } from '../accounts/paid-lock.ts';
import { prepaidRouteProof } from '../routing/prepaid-route.ts';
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

export function accountWatch(services: RuntimeServices, turn: Pick<RoutedTurn, 'account' | 'model' | 'route'>, request: RouteRequest, watch: Pick<StallWatch, 'cutPaid' | 'cutSwitchedOff'>): AccountWatch {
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
  const at = (current: ReturnType<typeof account>) => {
    const now = services.clock.now();
    const exhausted = !paidAllowed(services.settings) && current?.prepaidOnly
      && prepaidRouteProof(services, request, now, undefined, { account: current, modelId: turn.route.modelId });
    return { now, model: turn.model, plansLeft: !exhausted };
  };
  const check = () => {
    const current = account();
    assertChargeAllowed(services.settings, current, 'turn', at(current));
  };
  const cutIfLocked = () => { try { check(); } catch (error) { if (error instanceof WorkforceError) watch.cutPaid(error); } };
  return {
    check,
    limits(reading) {
      const current = account();
      const moment = at(current);
      const paid = current && paidSince(services.settings, current, reading, moment);
      services.accounts.updateLimits(turn.account.id, reading);
      if (paid) watch.cutPaid(accountPaidError(account(), paid, 'turn', moment));
    },
    cuts() {
      const offs = [
        services.bus.on('account.upserted', (changed) => {
          if (changed.id === turn.account.id && changed.enabled === false) watch.cutSwitchedOff();
          else if (turn.account.prepaidOnly) cutIfLocked();
        }),
        services.bus.on('settings.updated', cutIfLocked),
        ...(turn.account.prepaidOnly ? [services.bus.on('account.removed', cutIfLocked), services.bus.on('models.updated', cutIfLocked)] : []),
      ];
      return () => { for (const off of offs) off(); };
    },
  };
}
