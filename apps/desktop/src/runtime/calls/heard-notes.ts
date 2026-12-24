// Which call notes counted. A note that came by the sync counts by the word of its leg's own PC (call-peer.ts notedHere), and
// the same line can come through another PC first, or at the same moment: it is stored then and moves nothing. So a call
// remembers what counted, never what is still to come: the notes of each leg. A line that comes again from the PC that may
// say it counts unless it, or a newer one that undoes it, counted already – a join from before a leave joins nobody. A hang-up
// that names its stay (stay.ts) speaks of that stay alone: it is never too late, and only that stay's join is undone by it.
// A call that comes here from another PC starts with the notes the chat holds: they are the past, who is in it says its row.
// A leg can go out, or be in, without a note (a hang-up that hands the call on; a call taken), so a note the row does not show
// may have counted long ago, at any PC that held the call.
// Owns: that memory of one open call; it goes with the call (OpenCall.notes). Never: whose word counts, or the call's row.

import type { CallRecord } from '../../shared/model/call.ts';
import type { Message } from '../../shared/model/chat.ts';
import { parseStamp } from '../../shared/stamp.ts';
import type { RuntimeServices } from '../contracts.ts';
import { noteCounts, takesPart, type notedHere } from './call-peer.ts';
import { callNotes, notedDevice } from './call-row.ts';
import { phoneLegs } from './phone-legs.ts';
import { hungUp, sameStay } from './stay.ts';

export { onAgain } from '../devices/sync/came-again.ts';

type Noted = NonNullable<ReturnType<typeof notedHere>>;
type Made = Pick<Message, 'id' | 'createdAt'>;
/** A note as the call remembers it; `over`: the stay it ends, `stay`: the one it is of. */
type Heard = Made & { stay?: string; over?: string };

/** One PC made both, so its counter says which came first, whatever its clock said. */
function oneMaker(a: Made, b: Made): boolean {
  const [x, y] = [parseStamp(a.id), parseStamp(b.id)];
  return Boolean(x && y && x.user === y.user && x.device === y.device);
}
/** Whether `a` was made after `b`: by the counter of the PC that made both, else by the time. */
const after = (a: Made, b: Made): boolean => (oneMaker(a, b) ? parseStamp(a.id)!.counter > parseStamp(b.id)!.counter : a.createdAt > b.createdAt);
const heardOf = ({ id, createdAt }: Message, { device: { stay }, left, recording }: Noted): Heard => ({ id, createdAt, ...(stay && !recording ? { stay, ...(left ? { over: stay } : {}) } : {}) });
/** Whether the note `older` of a leg says nothing any more once `newer` was heard. */
const undoes = (newer: Heard, older: Heard): boolean => older.over === undefined && (newer.over === undefined || sameStay(newer.over, older.stay));
/** A leg of the call; its recording is told apart. */
const placeOf = ({ device, recording }: Noted): string => JSON.stringify([device.pc, device.participant, Boolean(recording)]);

/**
 * The row after a note that did not count. A hang-up can come here before the join of its stay, which another PC of the person
 * tells: that stay is over all the same (stay.ts), so the join that comes late joins nobody. Nobody leaves and no call ends by it.
 */
export function overtook(s: Pick<RuntimeServices, 'db' | 'chats'>, conversationId: string, record: CallRecord, { device, left, recording }: Noted): CallRecord {
  return left && !recording && device.stay && takesPart(s, conversationId, device.pc) ? hungUp(record, [], device.stay).record : record;
}

export class HeardNotes {
  /** The notes of each leg. */
  private readonly heard = new Map<string, Heard[]>();

  /** The memory of the call `call` as it opens on this PC. */
  constructor(s: RuntimeServices, call: { id: string; conversationId: string }) {
    for (const message of callNotes(s, call.conversationId, call.id)) this.keep(message, notedDevice(message)!);
  }

  private keep(message: Message, noted: Noted): void {
    const leg = placeOf(noted);
    this.heard.set(leg, [...(this.heard.get(leg) ?? []), heardOf(message, noted)]);
  }

  /** Whether `message`, which says `noted` of the call `record`, counts now; `again`: the line is known here and came from one more PC. */
  hear(s: RuntimeServices, record: CallRecord | undefined, noted: Noted, message: Message, again: boolean): boolean {
    const one = heardOf(message, noted);
    if (this.heard.get(placeOf(noted))?.some((other) => other.id === one.id || ((again || oneMaker(other, one)) && !after(one, other) && undoes(other, one)))) return false;
    // a phone hung up on one PC leaves with every leg of it, also where the call names it on another PC only (phone-legs.ts)
    const phone = record !== undefined && noted.left && noted.hungUp && phoneLegs(s, record, noted.device).length > 0;
    const counts = phone || noteCounts(s, message.conversationId, record, noted);
    if (counts || noted.left) this.keep(message, noted);
    return counts;
  }
}
