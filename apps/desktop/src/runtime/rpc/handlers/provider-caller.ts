// Who a provider-account call is made by: the person's own click, or an agent / script (shared by handlers/providers.ts).
// Owns: callingAgent, asCaller. Never: decides what the caller may do (the handlers and the vault do).

import type { ClientScope } from '../../../shared/api/protocol.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';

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
