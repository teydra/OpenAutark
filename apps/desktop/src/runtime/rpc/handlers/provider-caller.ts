// Who a provider-account call is made by: the person's own click, or an agent / script (shared by handlers/providers.ts),
// and whether the plan logins on offer are that person's: another CEO's phone may work this PC as its person does
// (devices/phones/scope.ts: scope 'device') or as that CEO ('person'), but the plans somebody signed in to are offered to
// them alone (22.12.2026, 2.1.164).
// Owns: callingAgent, asCaller, plansOwner, offersFor, offersOnly, and accounts.planPc, the person's word which PCs are theirs. Never: decides what else the caller may do (the handlers and the vault do).

import type { ClientScope } from '../../../shared/api/protocol.ts';
import type { DetectionReport } from '../../../shared/model/providers.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { asideScope } from '../../security/person-click.ts';
import { isPersonClick, isPersonScope, notTheirClick } from '../../security/rpc-guard.ts';
import { input, notFound, optBool, text } from '../params.ts';
import { ownWord } from '../own-word.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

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

/** False only for another user's phone, whichever scope it gets: the offers (DetectionReport.found, notMine) are this PC's user's. */
function ownOffers({ scope, services }: Caller): boolean {
  if (scope.kind === 'person') return false;
  if (scope.kind !== 'device') return true;
  const me = services.numbers?.self()?.user;
  const theirs = services.numbers?.deviceByRef(scope.deviceId)?.user;
  return me === undefined || theirs === undefined || me === theirs; // no number yet: this PC's own phone (devices/phones/scope.ts)
}

/** This PC's user themselves, in the window or on a phone of theirs: whose plans these are. No agent or script in any mode, no other user's phone, and no tap that may be an agent's (security/person-click.ts). */
export const plansOwner = (ctx: Caller): boolean => isPersonClick(ctx.scope) && ownOffers(ctx);

/** The report as this caller sees it: the offers name the person's plans and other companies, so only the person gets them, no agent or script. On their phone's own screen it stays whole while an agent works there: this is read, not clicked. */
export function offersFor(ctx: Caller, report: DetectionReport): DetectionReport {
  if (isPersonScope(ctx.scope) && !asideScope(ctx.scope) && ownOffers(ctx)) return report;
  const { notMine: _, ...rest } = report;
  return { ...rest, found: [] };
}

/** Refuses another user's phone: it neither uses nor turns down a login that is on offer to this PC's user. */
export function offersOnly(ctx: Caller): void {
  if (!ownOffers(ctx)) throw new WorkforceError('forbidden', 'These sign-ins are offered to the person this PC belongs to, not to you.');
}

export function registerPlanPcs(table: HandlerTable): void {
  table.add('accounts.planPc', { agent: 'person', secure: true, params: {
    type: 'object',
    description: 'The person\'s word whether that PC in their devices is theirs (DetectionReport.notMine); only the person, in every mode.',
    properties: { device: { type: ['string', 'null'], maxLength: 128 }, mine: { type: ['boolean', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    // Not personOnly: a PC another member's device wrote into the list asks here too, so no agent answers in any mode
    if (!isPersonClick(ctx.scope)) throw notTheirClick(ctx.scope, 'Only the person says which PCs are theirs, in Autark\'s window or on their phone.');
    offersOnly(ctx);
    const o = input(params);
    const mine = optBool(o, 'mine');
    if (mine === undefined) throw new WorkforceError('bad_request', 'mine must be true or false.');
    // "Not mine" only takes away; "It is mine" proves that PC, so a phone that is only listed here cannot say it
    if (mine && !ownWord(ctx)) throw new WorkforceError('forbidden', 'Say this in Autark\'s window on this PC, or on a phone you accepted there.');
    if (!ctx.services.accounts.planPc) notFound('Plans of other PCs');
    ctx.services.accounts.planPc!(text(o, 'device', { max: 128 }), mine);
    return { ok: true as const };
  });
}
