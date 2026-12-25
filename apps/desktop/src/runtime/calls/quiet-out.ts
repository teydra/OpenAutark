// 7.1.16: every device of a person stays in a call, but one has their sound; the others sit in it quiet, their microphones closed
// (call-attach.ts). Who hangs up on the one with the sound has left the call: a quiet device left behind would get the sound and
// say nothing, and a call of two people would not end. So the quiet ones leave with it, wherever they are. Not with a lost
// connection, not when the device only went on by another PC, and not in a room, whose devices leave one by one – those callers
// do not ask here. A hang-up on a quiet device takes that one alone.
// Owns: which legs of a row those are, and the row without them. Never: a note's word, a leg in memory or whether the call ends.

import { soundLeg } from '../../shared/model/call-audio.ts';
import { callDevices, callHolder, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import { samePhone } from '../../shared/model/same-phone.ts';
import { withoutDevices } from './call-row.ts';
import { legStay, over, sameStay } from './stay.ts';

/** The legs that leave with a hang-up on `who` (callHolder form), the holder's too; none when `who` has not its person's sound. The same phone, in again by another stay, hung up nowhere. */
function along(record: CallRecord, who: string): CallJoin[] {
  const loud = callDevices(record).find((leg) => callHolder(leg) === who), person = loud?.personId;
  if (!loud || !person || soundLeg(record, person) !== who) return [];
  const cameBack = (leg: CallJoin) => samePhone(leg, loud) && !sameStay(legStay(record, loud), legStay(record, leg));
  return callDevices(record).filter((leg) => leg.personId === person && callHolder(leg) !== who && !cameBack(leg));
}
const holds = (record: CallRecord, leg: CallJoin): boolean => !record.holderOut && callHolder(leg) === callHolder(record);

/** The quiet legs beside the holder that leave with a hang-up on `who`. */
export const quietWith = (record: CallRecord, who: string): CallJoin[] => along(record, who).filter((leg) => !holds(record, leg));

/** Whether the device that holds the call is such a quiet one: it leaves as a holder does, so the call goes on by the next device or ends (call-log.ts noted). */
export const quietHolds = (record: CallRecord, who: string): boolean => along(record, who).some((leg) => holds(record, leg));

/** `row` without the quiet legs that `before` gives to `who`. Their stays are over: a PC with such a leg reads there that it is out. */
export function withoutQuiet(row: CallRecord, before: CallRecord, who: string): CallRecord {
  const legs = quietWith(before, who);
  const told = legs.reduce((next, leg) => { const stay = legStay(before, leg); return stay ? over(next, stay) : next; }, row);
  return withoutDevices(told, legs.map(callHolder));
}
