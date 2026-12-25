// Owns: which calls a connection is told of. Never: starting or ending calls.
// The same device filter on connect and on every event. Running calls remain joinable, except one in another CEO's own chat:
// that is listed only for a person who is in it.
import type { ClientScope } from '../../shared/api/protocol.ts';
import { callDevices, callRecord, type LiveCall, type PhoneRing } from '../../shared/model/call.ts';
import type { RuntimeServices } from '../contracts.ts';
import { quiet, thisPc } from '../calls/call-row.ts';
import { ownerHere, ownLeg } from '../calls/live/call-people.ts';

export function ringForDevice(s: RuntimeServices, scope: ClientScope, ring?: PhoneRing): boolean {
  if (!ring?.devices) return true;
  const id = scope.kind === 'device' ? scope.deviceId : thisPc(s) ?? 'pc';
  return ring.devices.some((target) => target.device === id);
}

/** The person of this PC is in the call, with whichever device: their live voice ends once its call leaves the list. */
function isIn(s: RuntimeServices, { rowId }: LiveCall): boolean {
  const row = quiet(() => s.chats.message(rowId), undefined);
  const record = row && callRecord(row);
  if (!record) return false;
  const me = ownerHere(s);
  return callDevices(record).some((leg) => ownLeg(leg, me));
}

/** `theirs`: whether a chat is another CEO's own; none: every running call is listed. */
export function liveForDevice(s: RuntimeServices, scope: ClientScope, calls: LiveCall[], theirs?: (chat: string) => boolean): LiveCall[] {
  return calls.filter((call) => (call.state === 'ringing' ? ringForDevice(s, scope, call.phoneRing) : !theirs?.(call.conversationId) || isIn(s, call)))
    .map((call) => scope.kind === 'device' && call.state === 'ringing' && call.phoneRing?.alert
      ? { ...call, alert: call.phoneRing.alert } : call);
}
