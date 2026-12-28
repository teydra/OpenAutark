// Who makes one call: the scope its connection was let in with, and for a phone what its app says about this one call (shared/api/protocol.ts):
// its page was on another display than the phone's own (`aside`), or an agent used the phone just now (`agentTap`).
// Owns: reading those two marks off the frame. Never: lets a mark give anything – they only ever take something away
// (security/person-click.ts) –, and never reads one off a client that is no phone.

import type { ClientScope, RpcRequest } from '../../shared/api/protocol.ts';
import { adbTouchedJustNow } from '../phone/adb-touch.ts';

export function callScope(scope: ClientScope, request: RpcRequest): ClientScope {
  if (scope.kind !== 'device' && scope.kind !== 'person') return scope;
  const aside = request.aside === true, agentTap = request.tap === 'agent' || (request.tap === 'sent' && adbTouchedJustNow());
  return aside || agentTap ? { ...scope, ...(aside ? { aside: true as const } : {}), ...(agentTap ? { agentTap: true as const } : {}) } : scope;
}
