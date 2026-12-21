// Who sees the code of a device asking to join (2.1.82, review of PR 904): the 4-digit code proves the device is the one
// that asked only when whoever accepts reads it on the joining side. So this side hands a waiting row's code to the person
// alone – the window, main's link, the person token and their paired phone (security/rpc-guard.ts isPersonScope), who
// compare it on both screens – and never to an owner session that is not the person: an agent's own `wf`, a runtime.json
// token, a guest. Those get remote.state, remote.updated and the join notice ('notify', devices/connect-signals.ts) without
// it, and remote.decide does not accept for them: an agent accepts with devices.decide and the code the joining side gave
// it, where the tool compares it and the third wrong one declines (devices/requests-tool.ts). Before, an agent could read
// the code with `wf call remote.state` and accept with `wf call remote.decide`, past every one of those checks.
// No scope is the runtime itself (an internal call): it keeps the code.
// Owns: who sees a waiting row's code, the copies without it, and the refusal of an accept by remote.decide. Never: decides
// a request, or hides this device's own request's code (outgoing: the joining side shows it).

import type { ClientScope } from '../../shared/api/protocol.ts';
import type { EventName } from '../../shared/api/events.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { RemoteState } from '../../shared/model/remote.ts';
import { withoutJoinCode } from '../devices/connect-signals.ts';
import { isPersonScope } from '../security/rpc-guard.ts';

/** True for a caller that compares the code itself: the person (window, person token, phone), or the runtime itself. */
export function seesJoinCodes(scope: ClientScope | undefined): boolean {
  return scope === undefined || isPersonScope(scope);
}

/** remote.state as `scope` may see it: a waiting row's code only for the person ('' as while a row has none yet). */
export function joinStateFor(scope: ClientScope | undefined, state: RemoteState): RemoteState {
  if (seesJoinCodes(scope) || !state.incoming.some((row) => row.code)) return state;
  return { ...state, incoming: state.incoming.map((row) => ({ ...row, code: '' })) };
}

/** An event's payload as `scope` may see it (rpc/server.ts deliver): the same object unless it carries a waiting row's code. */
export function joinEventFor(scope: ClientScope, event: EventName, data: unknown): unknown {
  if (seesJoinCodes(scope) || !data || typeof data !== 'object') return data;
  if (event === 'remote.updated') return joinStateFor(scope, data as RemoteState);
  if (event === 'notify') return withoutJoinCode(data as { route?: unknown; title?: unknown });
  return data;
}

/** remote.decide: an accept from a caller that is not the person is refused (a decline needs no code, as devices.decide's). */
export function refuseBlindAccept(scope: ClientScope | undefined, accept: boolean): void {
  if (!accept || seesJoinCodes(scope)) return;
  throw new WorkforceError('forbidden', 'remote.decide accepts a device only from the person\'s own screen, where they compare its code on both devices: Settings › Devices in the window or on their paired phone. An agent of this company accepts with devices.decide and the 4-digit code the joining device shows (devices.requests lists the requests). A decline works here too.');
}
