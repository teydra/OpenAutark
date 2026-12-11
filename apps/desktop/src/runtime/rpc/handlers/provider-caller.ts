// Who a provider-account call is made by: the person's own click, or an agent / script (shared by handlers/providers.ts).
// Owns: byThePerson, callingAgent, asCaller. Never: decides what the caller may do (the handlers and the vault do).

import type { ClientScope } from '../../../shared/api/protocol.ts';

/**
 * The person's own click: the desktop window or their phone - not an agent's `wf` (owner scope with agentId), not the launch token alone.
 * Any `device` scope passes here; what keeps a device that is no person's out is the registration: every handler that asks personOnly is added with
 * `who: 'device-secure'` (the rpc table's own check) - a handler added with `who: 'device'` is open to every device on plain LAN http too.
 */
export function byThePerson(scope: ClientScope): boolean {
  return scope.kind === 'device' || (scope.kind === 'owner' && scope.person === true && !scope.agentId);
}

/**
 * The agent a call is made for, when it is not the person's own click: an agent's `wf`, or – a script with the launch token names nobody –
 * a stand-in id, so the vault judges it as an agent either way (a handle's value is the vault's to release, secrets/service.ts use).
 */
export function callingAgent(scope: ClientScope): string | undefined {
  if (byThePerson(scope)) return undefined;
  return scope.kind === 'owner' && scope.agentId ? scope.agentId : 'unnamed-caller';
}

/** The add options' caller, only when it is not the person (the person's own click carries no `as`). */
export function asCaller(scope: ClientScope): { as?: string } {
  const as = callingAgent(scope);
  return as ? { as } : {};
}
