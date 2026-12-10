// Bind WebRTC signaling to the endpoint the authenticated RPC transport names.
// Owns: authenticated endpoint identity and the public projection of its targeted event.
import type { EventMap } from '../../shared/api/events.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';
import { callHolder } from '../../shared/model/call.ts';
import type { BusEventMap } from '../bus.ts';
import { thisPc } from '../calls/call-row.ts';
import type { RuntimeServices } from '../contracts.ts';

/** Only the trusted renderer port or an owner's paired device can speak as an RPC media endpoint. */
export function callSignalKey(scope: ClientScope): string | undefined {
  if (scope.kind === 'owner' && scope.desktop === true && scope.person === true && scope.main !== true && scope.agentId === undefined) return 'pc';
  if (scope.kind === 'device' && scope.secure === true && scope.deviceId && scope.deviceId !== 'pc') return scope.deviceId;
  return undefined;
}

/** Signal producers validate the running call; RPC checks the exact local recipient and omits the private routing target. */
export function callSignalFor(services: Pick<RuntimeServices, 'db'>, scope: ClientScope, data: unknown): EventMap['calls.signal'] | undefined {
  const key = callSignalKey(scope);
  const signal = data as BusEventMap['calls.signal'] | undefined;
  if (!key || !signal?.to) return undefined;
  const pc = thisPc(services);
  if (!pc || signal.to !== callHolder({ pc, participant: `device:${key}` })) return undefined;
  return { conversationId: signal.conversationId, callId: signal.callId, from: signal.from, data: signal.data };
}
