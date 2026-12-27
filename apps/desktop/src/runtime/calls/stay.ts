// 7.1.9: one stay of a device in a call – from its Join to its hang-up, also when its link moves to another PC meanwhile.
// The page makes its id (ui/chat/call/stay.ts) and says it with calls.start, every spoken line and calls.end. The call's row
// keeps which leg belongs to which stay (`stays`) and which stays are over (`out`), so every PC reads there that a leg is a
// leftover, and a person who hung up and came back (a new stay) is never taken for one. A leg, note or app without a stay is
// treated as before it existed.
// Owns: reading and writing those two fields. Never: who is in a call (call-log.ts) or what a leave ends (leave-rule.ts).

import { callDevices, callHolder, type CallDevice, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import type { OverStays } from './call-members.ts';

/** The stays over in one call, newest last: far more than come back late. */
const OUT = 40;
export const STAY_MAX = 64;

type Stays = Pick<CallRecord, 'stays' | 'out'>;

/** A stay as a synced note or a request says it, else nothing. */
export const stayIn = (value: unknown): { stay?: string } => (typeof value === 'string' && value && value.length <= STAY_MAX ? { stay: value } : {});

/** The leg `who` (callHolder form) belongs to `stay` from now on; none: to no known one. */
export function stayed<T extends Stays>(record: T, who: string, stay: string | undefined): T {
  if (record.stays?.[who] === stay) return record;
  const { [who]: _had, ...rest } = record.stays ?? {};
  const next = { ...record, stays: { ...rest, ...(stay ? { [who]: stay } : {}) } };
  if (!Object.keys(next.stays).length) delete (next as Stays).stays;
  return next;
}

export const isOver = (record: Stays | undefined, stay: string | undefined): boolean => stay !== undefined && record?.out?.includes(stay) === true;
/** A leave that names the `next` stay of its device is no hang-up of the person while that one is not over: the device moved. */
export const movedOn = (record: Stays, { next }: Pick<CallJoin, 'next'>): boolean => next !== undefined && !isOver(record, next);
export const over = <T extends Stays>(record: T, stay: string): T => (isOver(record, stay) ? record : { ...record, out: [...(record.out ?? []), stay].slice(-OUT) });

/**
 * The row the holder leaves: its `stay` is over (none: its connection closed), its leg `who` belongs to none any more. `who` is
 * given when another device holds from now on, and that one is in: an earlier holder that was only the call's place takes its
 * `holderOut` along (7.1.19), or the new holder counts as gone and a call of two ends under it.
 */
export function left(record: CallRecord, stay: string | undefined, who?: string): CallRecord {
  const next = stay ? over(record, stay) : record;
  if (!who) return next;
  const { holderOut: _out, ...held } = stayed(next, who, undefined);
  return held;
}

/** A hang-up of `stay` means the leg with `theirs`: the same one, or one of the two is not known (an older app or PC). */
export const sameStay = (stay: string | undefined, theirs: string | undefined): boolean => stay === undefined || theirs === undefined || stay === theirs;
export const legStay = (record: Stays, leg: Pick<CallJoin, 'participant' | 'pc'>): string | undefined => record.stays?.[callHolder(leg)];

/** The row gives `stay` to another device than `participant`: only that one's own word ends it. */
export const othersStay = (record: CallRecord | undefined, participant: string, stay: string): boolean => record !== undefined && callDevices(record).some((leg) => leg.participant !== participant && legStay(record, leg) === stay);

/** What a hang-up of `stay` by the legs `mine` leaves over: those of another stay stay in, and nobody ends a stay the row gives to someone else. */
export function hungUp(record: CallRecord, mine: readonly CallJoin[], stay: string): { record: CallRecord; out: CallJoin[] } {
  const own = new Set(mine.map(callHolder));
  const theirs = callDevices(record).some((leg) => legStay(record, leg) === stay && !own.has(callHolder(leg)));
  return { record: theirs ? record : over(record, stay), out: mine.filter((leg) => sameStay(stay, legStay(record, leg))) };
}

/** The legs a row still names although `heard` – the ends this PC knows – has their stay, with the stay their device goes on by (`next`) when it only moved; each one once, and once more when that device hung up too. */
export function leftovers(record: CallRecord, heard: Pick<OverStays, 'has' | 'add' | 'goesOn'>): CallJoin[] {
  return callDevices(record).flatMap((leg) => {
    const stay = legStay(record, leg);
    if (!stay || isOver(record, stay) || !heard.has(record.id, stay)) return [];
    const next = heard.goesOn(record.id, stay), told = `${stay} ${next ? 'moved' : 'told'}`;
    if (heard.has(record.id, told)) return [];
    heard.add(record.id, told);
    return [{ ...leg, stay, ...(next ? { next } : {}) }];
  });
}

/** A leg that went by a closed connection says no stay: only a hang-up ends one. */
export function unstayed<T extends Pick<CallDevice, 'stay'>>(device: T): T { const { stay: _stay, ...rest } = device; return rest as T; }
