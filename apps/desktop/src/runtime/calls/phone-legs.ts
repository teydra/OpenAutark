// 7.1.7: a phone whose channel to the calling PC broke for a moment speaks on through another PC, so one call can name it
// on two PCs of its person. A person hangs up a phone, not a leg: every leg of it leaves, wherever they pressed it. A
// connection that closes takes only its own leg (call-log.ts end, dropped) – the phone may be in by the other one.
// Owns: which legs of a call are that phone, and how a PC tells the hang-up of one on another PC. Never: a call's state.

import { callDevices, callState, type CallDevice, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import { samePhone } from '../../shared/model/same-phone.ts';
import type { RuntimeServices } from '../contracts.ts';
import { ownRow } from '../devices/sync/home.ts';
import { otherPerson } from './call-peer.ts';
import { thisPc } from './call-row.ts';
import { legStay, sameStay } from './stay.ts';

type Leg = Pick<CallJoin, 'participant' | 'pc' | 'personId'>;

/** Whether the leg is on another person's PC: a member's, or another CEO's. */
const theirs = (s: Pick<RuntimeServices, 'db'>, { pc }: Leg): boolean => pc !== undefined && (otherPerson(s, pc) || !ownRow(s.db, pc));

/** The legs of the call that are the phone `device`, on every PC of its person. Another person's PC never speaks for it. */
export function phoneLegs(s: Pick<RuntimeServices, 'db'>, record: CallRecord, device: Leg): CallJoin[] {
  const samePerson = (leg: Leg) => leg.pc === device.pc || (leg.personId !== undefined && leg.personId === device.personId) || (!theirs(s, leg) && !theirs(s, device));
  return callDevices(record).filter((leg) => samePhone(leg, device) && samePerson(leg));
}

/** The key by which this PC knows the phone a note names; undefined: no phone, or told by another person's PC. */
export const phoneKey = (s: Pick<RuntimeServices, 'db'>, device: Leg): string | undefined =>
  samePhone(device, device) && !theirs(s, device) ? device.participant.slice('device:'.length) : undefined;

/** The stay of this phone's leg on another PC that its new Join here ends: an app that started again hung up nowhere. */
export function earlierStay(s: Pick<RuntimeServices, 'db'>, record: CallRecord | undefined, device: Pick<CallDevice, 'key' | 'stay'>): string | undefined {
  const pc = thisPc(s);
  if (!record || !pc || !device.stay) return undefined;
  return phoneLegs(s, record, { participant: `device:${device.key}`, pc }).filter((leg) => leg.pc !== pc).map((leg) => legStay(record, leg)).find((stay) => stay !== undefined && stay !== device.stay);
}

/** The phone `deviceKey` of this PC as this PC tells its hang-up, when the running call names it on another PC (a PC speaks only for its own legs: call-peer.ts servePeer); else undefined. A leg of another stay is not meant. */
export function phoneElsewhere(s: Pick<RuntimeServices, 'db' | 'clock'>, record: CallRecord | undefined, deviceKey: string, stay?: string): CallJoin | undefined {
  const pc = thisPc(s);
  if (!record || !pc || callState(record, s.clock.now()) !== 'running') return undefined;
  const away = phoneLegs(s, record, { participant: `device:${deviceKey}`, pc }).find((leg) => leg.pc !== pc && sameStay(stay, legStay(record, leg)));
  return away && { ...away, pc, ...(stay ? { stay } : {}) };
}
