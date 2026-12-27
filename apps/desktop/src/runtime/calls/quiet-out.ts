// 7.1.16: every device of a person stays in a call, but one has their sound; the others sit in it quiet, their microphones closed
// (call-attach.ts). Who hangs up on the one with the sound has left the call: a quiet device left behind would get the sound and
// say nothing, and a call of two people would not end. So the quiet ones leave with it, wherever they are – one on its way to
// another PC at that moment too, which no row names (heard-notes.ts knows it). Not with a lost connection – its person may talk on
// with another device – but with the End they press on it after that: the hang-up names the stays that were in when the connection
// closed (CallJoin.along), so a device they pressed Join on since stays in. The same goes for an End on a device that is on its way
// to another PC itself, with the sound. Not when the device only went on by another PC, and not in a room, whose devices leave one
// by one – those callers do not ask here. A hang-up on a quiet device takes that one alone.
// Owns: which legs of a row those are, and the row without them. Never: a note's word, a leg in memory or whether the call ends.

import { soundLeg } from '../../shared/model/call-audio.ts';
import { callDevices, callHolder, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import { samePhone } from '../../shared/model/same-phone.ts';
import { withoutDevices } from './call-row.ts';
import { legStay, over, sameStay } from './stay.ts';

/** The person who has left the call by a hang-up on `who` (callHolder form): the one whose sound it has; undefined: a quiet device, nobody's, or not in. */
export function leaver(record: CallRecord, who: string): string | undefined {
  const person = callDevices(record).find((leg) => callHolder(leg) === who)?.personId;
  return person && soundLeg(record, person) === who ? person : undefined;
}

/** Whether `device`, a leg of the call, sits in it quiet: another device of its person has their sound, not the same phone by another PC. */
export function isQuiet(record: CallRecord, device: CallJoin): boolean {
  const had = device.personId ? soundLeg(record, device.personId) : undefined, loud = callDevices(record).find((leg) => callHolder(leg) === had);
  return loud !== undefined && callHolder(loud) !== callHolder(device) && !samePhone(loud, device);
}

/** The legs that leave with a hang-up on `who` (callHolder form), the holder's too; none when `who` has not its person's sound. The same phone, in again by another stay, hung up nowhere. */
function along(record: CallRecord, who: string): CallJoin[] {
  const loud = callDevices(record).find((leg) => callHolder(leg) === who), person = leaver(record, who);
  if (!loud || !person) return [];
  const cameBack = (leg: CallJoin) => samePhone(leg, loud) && !sameStay(legStay(record, loud), legStay(record, leg));
  return callDevices(record).filter((leg) => leg.personId === person && callHolder(leg) !== who && !cameBack(leg));
}
/** Whether `leg` is the device that holds the call. */
export const holds = (record: CallRecord, leg: CallJoin): boolean => !record.holderOut && callHolder(leg) === callHolder(record);

/** The quiet legs beside the holder that leave with a hang-up on `who`. */
export const quietWith = (record: CallRecord, who: string): CallJoin[] => along(record, who).filter((leg) => !holds(record, leg));

/** Whether the device that holds the call is such a quiet one: it leaves as a holder does, so the call goes on by the next device or ends (call-log.ts noted). */
export const quietHolds = (record: CallRecord, who: string): boolean => along(record, who).some((leg) => holds(record, leg));

/** The stays of all legs that a hang-up on `who` would take along now, the holder's too. */
export const quietStays = (record: CallRecord | undefined, who: string): string[] => (record ? along(record, who).flatMap((leg) => legStay(record, leg) ?? []) : []);

/** The legs still in by a stay that a late hang-up of `device` takes along, the holder's too: its own person's alone. */
export const alongNow = (record: CallRecord, device: CallJoin): CallJoin[] =>
  callDevices(record).filter((leg) => leg.personId !== undefined && leg.personId === device.personId && device.along?.includes(legStay(record, leg) ?? ''));

/** `row` without the quiet legs that `before` gives to `who`. */
export const withoutQuiet = (row: CallRecord, before: CallRecord, who: string): CallRecord => withoutLegs(row, before, quietWith(before, who));

/** `row` without `legs` of `before`, none of them its holder. Their stays are over: a PC with such a leg reads there that it is out. */
export function withoutLegs(row: CallRecord, before: CallRecord, legs: readonly CallJoin[]): CallRecord {
  const told = legs.reduce((next, leg) => { const stay = legStay(before, leg); return stay ? over(next, stay) : next; }, row);
  return withoutDevices(told, legs.map(callHolder));
}
