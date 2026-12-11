// Outages of agent turns (a usage limit, or no model/account reachable): no failure of the work, retried when it ends.
// isOutage names those turn outcomes (a task's ownership outcome; an account outage is no failure, agents/turn-finish.ts);
// healsItself names the errors after which a turn's wake goes back (agents/dispatch-runs.ts) instead of a Retry the person
// must press.
// Einfach-Runde 2 point 3 (30.11.2026): the three trackers of account and model changes (chat redelivery, the task watcher,
// split holds) and the online settle are gone – the dispatcher's one gate waits for a usable account (agents/dispatch-gate.ts).
// Owns: these pure helpers. Never: plans wakes, reads services, or polls.

import type { WorkforceErrorData } from '../../shared/errors.ts';
import { isDeclined } from '../engines/shared.ts';

/** A usage limit or an outage (signed out, nothing connected, connection lost): no stall, retried later. */
export const isOutage = (outcome: string): boolean => outcome === 'limit' || outcome === 'unavailable';

/**
 * An outage, a limit or a transient engine error (unavailable, rate_limited, timeout, internal) – never a setup the person
 * must change (details.setup), a declined request (agents/declined.ts: asked again it is declined again) or a Stop
 * ('cancelled'): the turn's wake goes back and the turn runs again by itself.
 */
export function healsItself(error: Pick<WorkforceErrorData, 'code' | 'details'> | undefined): boolean {
  return Boolean(error && ['unavailable', 'rate_limited', 'timeout', 'internal'].includes(error.code) && error.details?.setup !== true && !isDeclined(error));
}
