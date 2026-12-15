// Owns: incoming-call visibility per connection. Never: starting or ending calls.
// The same device filter on connect and on every event. Running calls remain joinable.
import type { ClientScope } from '../../shared/api/protocol.ts';
import type { LiveCall, PhoneRing } from '../../shared/model/call.ts';
import type { RuntimeServices } from '../contracts.ts';
import { thisPc } from '../calls/call-row.ts';

export function ringForDevice(s: RuntimeServices, scope: ClientScope, ring?: PhoneRing): boolean {
  if (!ring?.devices) return true;
  const id = scope.kind === 'device' ? scope.deviceId : thisPc(s) ?? 'pc';
  return ring.devices.some((target) => target.device === id);
}

export function liveForDevice(s: RuntimeServices, scope: ClientScope, calls: LiveCall[]): LiveCall[] {
  return calls.filter((call) => call.state !== 'ringing' || ringForDevice(s, scope, call.phoneRing))
    .map((call) => scope.kind === 'device' && call.state === 'ringing' && call.phoneRing?.alert
      ? { ...call, alert: call.phoneRing.alert } : call);
}
