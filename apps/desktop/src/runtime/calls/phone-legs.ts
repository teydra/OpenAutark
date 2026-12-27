// 7.1.7: a phone whose channel to the calling PC broke for a moment speaks on through another PC, so one call can name it
// on two PCs of its person. A person hangs up a phone, not a leg: every leg of it leaves, wherever they pressed it. A
// connection that closes takes only its own leg (call-log.ts end, dropped) – the phone may be in by the other one. 7.1.13: a start
// that failed is told to the PC that took it, when the page is on another one by then. 2.1.217: what only a PC with a leg of the
// phone can do (a recording) works from the page's new PC too: the phone comes in there first.
// Owns: which legs of a call are that phone, and how a PC tells the leave of one on another PC. Never: a call's state.

import { callDevices, callState, type CallDevice, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import { samePhone } from '../../shared/model/same-phone.ts';
import type { RuntimeServices } from '../contracts.ts';
import { ownRow } from '../devices/sync/home.ts';
import type { CallLog } from './call-log.ts';
import { otherPerson } from './call-peer.ts';
import { deviceNote, thisPc } from './call-row.ts';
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

/** The phone `deviceKey` of this PC as this PC tells its hang-up, when the running call names it on another PC (a PC speaks only for its own legs: call-peer.ts servePeer); else undefined. A leg of another stay is not meant. `asked`: the stay the page said; without one it says none, or with `known` the one the row gives that leg. */
export function phoneElsewhere(s: Pick<RuntimeServices, 'db' | 'clock'>, record: CallRecord | undefined, deviceKey: string, asked?: string, known = false): CallJoin | undefined {
  const pc = thisPc(s);
  if (!record || !pc || callState(record, s.clock.now()) !== 'running') return undefined;
  const away = phoneLegs(s, record, { participant: `device:${deviceKey}`, pc }).find((leg) => leg.pc !== pc && sameStay(asked, legStay(record, leg)));
  const stay = asked ?? (known && away ? legStay(record, away) : undefined);
  return away && { ...away, pc, ...(stay ? { stay } : {}) };
}

/**
 * The phone's start failed, nobody hung up, and another PC of its person took it: that PC is told and drops the leg itself, by the
 * leg's stay, so a Join the phone made there since stays in. Always by the chat's sync, which only that person's PCs read: a PC of
 * another person that holds the call hears it from the PC with the leg. A PC of an older Autark reads a leave of no leg it knows and
 * keeps the phone in, as it did before. Returns whether there was a leg to tell of.
 */
export function dropElsewhere(s: RuntimeServices, conversationId: string, record: CallRecord | undefined, deviceKey: string, asked?: string): boolean {
  const device = phoneElsewhere(s, record, deviceKey, asked, true);
  // The page asks once: a note that cannot be stored is in the log, as every other one (CallLog.note).
  if (record && device) try { s.chats.send(deviceNote(conversationId, record.id, device, true, false, undefined, undefined, true)); } catch (error) { s.log.warn('call join note not stored', { callId: record.id, error: String(error) }); }
  return device !== undefined;
}

/**
 * 2.1.217: the page of a phone that is in the running call through another PC of its person asks this PC for something that needs a
 * leg here: the phone comes in here too, as its next spoken line would bring it in – by the stay it has, so one hang-up ends both
 * legs, and its sound stays where it is. A device that is in here already, or not in the call at all, changes nothing.
 */
export function comesHere(s: RuntimeServices, log: Pick<CallLog, 'live' | 'record' | 'attach'>, conversationId: string, callId: string, device: CallDevice, signal?: AbortSignal): void {
  if (log.live(conversationId, callId, device.key)) return;
  const leg = phoneElsewhere(s, log.record(conversationId, callId), device.key, undefined, true);
  if (leg) log.attach(conversationId, callId, { ...device, ...(leg.stay ? { stay: leg.stay } : {}) }, signal ? { signal } : {});
}
