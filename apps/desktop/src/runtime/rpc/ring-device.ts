// Owns: which calls a connection is told of, and which chats it may call in. Never: starting or ending calls.
// The same device filter on connect and on every event. Running calls remain joinable, except one in another CEO's own chat:
// that is a person's only while they are in it, or while it rings on their device by name.
import type { ClientScope } from '../../shared/api/protocol.ts';
import { callDevices, callRecord, type LiveCall, type PhoneRing } from '../../shared/model/call.ts';
import type { RuntimeServices } from '../contracts.ts';
import { quiet, thisPc } from '../calls/call-row.ts';
import { ownerHere, ownLeg } from '../calls/live/call-people.ts';
import { ringsOf } from '../calls/wiring.ts';
import { actorOf } from './actor.ts';
import type { HandlerContext } from './table.ts';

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

/** A call in another CEO's own chat that is this person's all the same. */
const isMine = (s: RuntimeServices, scope: ClientScope, call: LiveCall): boolean =>
  (call.state === 'ringing' ? Boolean(call.phoneRing?.devices) && ringForDevice(s, scope, call.phoneRing) : isIn(s, call));

/** `theirs`: whether a chat is another CEO's own; none: every running call is listed. */
export function liveForDevice(s: RuntimeServices, scope: ClientScope, calls: LiveCall[], theirs?: (chat: string) => boolean): LiveCall[] {
  return calls.filter((call) => (theirs?.(call.conversationId) ? isMine(s, scope, call) : call.state !== 'ringing' || ringForDevice(s, scope, call.phoneRing)))
    .map((call) => scope.kind === 'device' && call.state === 'ringing' && call.phoneRing?.alert
      ? { ...call, alert: call.phoneRing.alert } : call);
}

/** A call method that names a chat asks here first: refused in another CEO's own chat (actor.ts mayAct), unless a call there is this person's. */
export function mayCall(ctx: HandlerContext, conversationId: string): void {
  const { services: s, scope } = ctx, actor = actorOf(ctx);
  if (!actor.others(conversationId)) return;
  const calls = ringsOf(s)?.live() ?? [];
  if (!calls.some((call) => call.conversationId === conversationId && isMine(s, scope, call))) actor.mayAct(conversationId);
}
