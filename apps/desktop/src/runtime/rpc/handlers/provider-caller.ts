// Who a provider-account call is made by: the person's own click, or an agent / script (shared by handlers/providers.ts),
// and whether the plan logins on offer are that person's: another CEO's phone may work this PC as its person does
// (devices/phones/scope.ts: scope 'device') or as that CEO ('person'), but the plans somebody signed in to are offered to
// them alone (22.12.2026, 2.1.164).
// Owns: callingAgent, asCaller, offersFor, offersOnly. Never: decides what else the caller may do (the handlers and the vault do).

import type { ClientScope } from '../../../shared/api/protocol.ts';
import type { DetectionReport } from '../../../shared/model/providers.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import type { HandlerContext } from '../table.ts';

/**
 * The agent a call is made for, when it is not the person's own click: an agent's `wf`, or – a script with the launch token names nobody –
 * a stand-in id, so the vault judges it as an agent either way (a handle's value is the vault's to release, secrets/service.ts use).
 * Any `device` scope counts as the person (isPersonScope); what keeps a device on plain LAN http out is the registration:
 * every handler that asks this is added with `secure: true`.
 */
export function callingAgent(scope: ClientScope): string | undefined {
  if (isPersonScope(scope)) return undefined;
  return scope.kind === 'owner' && scope.agentId ? scope.agentId : 'unnamed-caller';
}

/** The add options' caller, only when it is not the person (the person's own click carries no `as`). */
export function asCaller(scope: ClientScope): { as?: string } {
  const as = callingAgent(scope);
  return as ? { as } : {};
}

type Caller = Pick<HandlerContext, 'scope' | 'services'>;

/** False only for another user's phone, whichever scope it gets: the offers (DetectionReport.found, planPcs) are this PC's user's. */
function ownOffers({ scope, services }: Caller): boolean {
  if (scope.kind === 'person') return false;
  if (scope.kind !== 'device') return true;
  const me = services.numbers?.self()?.user;
  const theirs = services.numbers?.deviceByRef(scope.deviceId)?.user;
  return me === undefined || theirs === undefined || me === theirs; // no number yet: this PC's own phone (devices/phones/scope.ts)
}

/** The report as this caller sees it: the offers name the person's plans and other companies, so only the person gets them, no agent or script. */
export function offersFor(ctx: Caller, report: DetectionReport): DetectionReport {
  if (ownOffers(ctx) && isPersonScope(ctx.scope)) return report;
  const { planPcs: _, ...rest } = report;
  return { ...rest, found: [] };
}

/** Refuses another user's phone: it neither uses nor turns down a login that is on offer to this PC's user. */
export function offersOnly(ctx: Caller): void {
  if (!ownOffers(ctx)) throw new WorkforceError('forbidden', 'These sign-ins are offered to the person this PC belongs to, not to you.');
}
