// A call linked to an outside meeting can have several seats there: each PC brings its own person in, and the PC holding the
// call also carries everyone without a seat of their own (phones on other PCs, older apps, web guests) and the agents.
// Two people with different seats hear each other through the outside meeting, so their direct sound has to stay silent.
// Owns: which seat carries whom, and what that means between two legs. Never: a seat's start or end (runtime/calls/outside).

import { callHolder, isOutsideLeg, OUTSIDE_LEG, type CallJoin, type CallRecord } from './call.ts';
import { pictureAgent } from './picture-leg.ts';

type Leg = Pick<CallJoin, 'pc' | 'participant'>;
type Seats = { pc?: string; joined?: readonly Leg[] };

/** The seat that carries `leg` outside, else undefined: its own PC's, else that of the PC holding the call, else the first. An agent's picture goes with the call's. */
export function seatOf(record: Seats, leg: Leg): Leg | undefined {
  const seats = (record.joined ?? []).filter(isOutsideLeg);
  const at = (pc: string | undefined) => seats.find((seat) => seat.pc === pc);
  return (pictureAgent(leg) ? undefined : at(leg.pc ?? record.pc)) ?? at(record.pc) ?? seats[0];
}

/**
 * How two legs of a call reach each other. `together`: directly, as without any seat. `away`: picture and side line directly,
 * the sound through the outside meeting. `apart`: not at all – two seats, a seat with somebody another one carries, and
 * a device that would not know to stay silent (only the PC's window reads `away`).
 */
export function betweenLegs(record: Seats, a: Leg, b: Leg): 'together' | 'away' | 'apart' {
  if (isOutsideLeg(a) && isOutsideLeg(b)) return 'apart';
  const [one, other] = [a, b].map((leg) => (isOutsideLeg(leg) ? leg : seatOf(record, leg)));
  if (!one || !other || callHolder(one) === callHolder(other)) return 'together';
  const silent = (leg: Leg) => leg.participant === 'device:pc' || pictureAgent(leg) !== undefined;
  return silent(a) && silent(b) ? 'away' : 'apart';
}

/** The call's people that the seat `me` carries, and whether the agents go with it; itself counted as in before the meeting let it in. */
export function carriedBy(record: CallRecord, me: Leg): { record: CallRecord; agents: boolean } {
  const all = { pc: record.pc, joined: [...(record.joined ?? []), ...(record.joined?.some((leg) => callHolder(leg) === callHolder(me)) ? [] : [me])] };
  const mine = (leg: Leg) => { const seat = seatOf(all, leg); return !!seat && callHolder(seat) === callHolder(me); };
  const agents = callHolder(all.joined.find((leg) => isOutsideLeg(leg) && leg.pc === record.pc) ?? all.joined.find(isOutsideLeg)!) === callHolder(me);
  return { agents, record: { ...record, joined: record.joined?.filter((leg) => !isOutsideLeg(leg) && mine(leg)), ...(mine(record) ? {} : { holderOut: true as const }) } };
}

/** Whether `id` is the seat of the same PC as `me` (both callHolder form): what goes there never leaves the PC. */
export const ownSeat = (me: string, id: string): boolean => id === `${me.slice(0, me.indexOf('/'))}/device:${OUTSIDE_LEG}`;
